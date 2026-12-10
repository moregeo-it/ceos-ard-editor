/**
 * Central client-side event bus.
 *
 * Event names and payloads mirror the server's realtime WebSocket envelope (`WorkspaceEvent` in
 * `ceos-ard-server/openapi.yaml` and `app/schemas/events.py`); `npm run check:events` checks that
 * the event names match, payloads are reviewed by hand. Client-only additions: `source` (`'local'` for this tab's own store actions,
 * `'remote'` for events forwarded from the WebSocket) and the `realtime.*` events.
 *
 * Stores subscribe in a `register*EventListeners()` called once from main.js. Only user-initiated
 * store actions emit. Handlers depend only on the event payload and their own store: their order
 * within one event is unspecified, so events carry complete snapshots. No Vue/Pinia imports here,
 * so the module also runs in Node scripts.
 *
 * @typedef {Object} FileItem
 * @property {string} name
 * @property {string} path Workspace-root-relative path, e.g. `/requirements/foo.yaml`.
 * @property {boolean} is_directory
 * @property {'added'|'modified'|'deleted'|'renamed'|null} status
 *
 * @typedef {Object} WorkspaceEvent
 * @property {string} type One of the `EVENTS` values.
 * @property {'local'|'remote'} source Client-only, stamped at dispatch. Defaults to 'local';
 *   only the realtime store overrides it when forwarding WebSocket events.
 * @property {string} ts ISO timestamp; server publish time for remote events.
 * @property {string|null} [actor_user_id] Who caused the change. Only present on remote events;
 *   local events omit it. The server filters this tab's own changes, so the current user as actor
 *   means one of their other tabs or devices.
 * @property {string|null} [path] Affected path. On `file.renamed`/`file.reverted` this is the
 *   pre-change path (legacy semantics); prefer `old_path` where present.
 * @property {FileItem|null} [file] Snapshot of the affected file/folder after the operation.
 * @property {string} [old_path] Pre-change path on `file.renamed` and on `file.reverted` when the
 *   revert undid a staged rename.
 * @property {boolean} [tracked] `file.deleted` only: whether the delete is tracked in git and
 *   therefore revertible.
 * @property {{sha: string, message: string, timestamp: string, author: string}} [commit]
 *   `file.committed` only.
 * @property {Array<{path: string, status: string, source?: string}>} [changes]
 *   `file.committed` only: the changes included in the commit.
 * @property {'updated'|'merged'|'succeeded'|'failed'} [status] `workspace.synced`: whether the
 *   workspace was fast-forwarded or merged with the changes from GitHub. Files may have changed at
 *   any depth. `problems.updated`: the status of the new report.
 * @property {Array<'title'|'description'|'selection'|'status'>} [fields] `workspace.updated` only: the
 *   changed workspace fields; refetch the workspace.
 * @property {string[]} [selection] `preview.generated` only: the selection the owner built the
 *   preview for; fetch the current preview instead of building.
 * @property {string} [toolchain] `preview.preparing` only: the toolchain a preview or download waits
 *   for, e.g. `ceos-ard-cli-0.5.9`. Sent to every client, the waiting one included.
 * @property {'build'} [check] `problems.updated` only: the check whose report changed; fetch the
 *   problems. Sent to every client, the one that started the check included.
 * @property {number} [errors] `problems.updated` only: the number of errors in the report.
 * @property {number} [warnings] `problems.updated` only: the number of warnings in the report.
 * @property {number} [seq] Present iff the event was published by the server broker.
 * @property {string} [target_user_id] `collaborator.revoked` and `collaborator.updated` only.
 * @property {string} [mode] `collaborator.updated` only: this user's new access mode; refetch the workspace.
 * @property {Object} [thread] `thread.created` and `thread.updated` only: the comment thread as the
 *   REST API returns it (see `services/comment.service.js`).
 * @property {string} [thread_id] `thread.deleted` only: the thread that went with its last comment.
 */

export const EVENTS = Object.freeze({
  // Server events — must match WorkspaceEventType in ceos-ard-server/openapi.yaml.
  FILE_SAVED: 'file.saved',
  FILE_CREATED: 'file.created',
  FILE_DELETED: 'file.deleted',
  FILE_RENAMED: 'file.renamed',
  FILE_REVERTED: 'file.reverted',
  FILE_COMMITTED: 'file.committed',
  COLLABORATOR_REVOKED: 'collaborator.revoked',
  COLLABORATOR_UPDATED: 'collaborator.updated',
  THREAD_CREATED: 'thread.created',
  THREAD_UPDATED: 'thread.updated',
  THREAD_DELETED: 'thread.deleted',
  WORKSPACE_ARCHIVED: 'workspace.archived',
  WORKSPACE_DELETED: 'workspace.deleted',
  WORKSPACE_SYNCED: 'workspace.synced',
  WORKSPACE_UPDATED: 'workspace.updated',
  PREVIEW_GENERATED: 'preview.generated',
  PREVIEW_PREPARING: 'preview.preparing',
  PROBLEMS_UPDATED: 'problems.updated',
  PROPOSAL_UPDATED: 'proposal.updated',
  // Only on the user's stream, see stores/realtime.js
  WORKSPACE_CREATED: 'workspace.created',
  COLLABORATOR_ADDED: 'collaborator.added',
  // Client-only events — never sent over the wire.
  REALTIME_RESYNCED: 'realtime.resynced',
  // The server refused or ended the stream (close 4003/1008) without a terminal event.
  REALTIME_ACCESS_LOST: 'realtime.access_lost',
});

const handlers = new Map(); // pattern -> Set<handler>

// Serializes all dispatches: one event is fully handled before the next starts, for WebSocket and
// local events alike.
let queue = Promise.resolve();
// The current workspace session, see startWorkspaceSession()
let session = 0;

let onError = (error, type) => console.error(`Event handler failed for ${type}:`, error);

/**
 * Set the global handler for errors thrown by event handlers (wired to the notifications store
 * in main.js). Handler errors never block other handlers or subsequent events.
 */
export function setEventErrorHandler(fn) {
  onError = fn;
}

function matches(pattern, type) {
  return (
    pattern === type ||
    pattern === '*' ||
    (pattern.endsWith('.*') && type.startsWith(pattern.slice(0, -1)))
  );
}

/**
 * Subscribe to events. `pattern` is an exact type (`EVENTS.FILE_SAVED`), a namespace (`'file.*'`),
 * or `'*'`. The handler receives the full event object and may be async; it is awaited before the
 * next handler runs. Returns an unsubscribe function.
 */
export function on(pattern, handler) {
  if (!handlers.has(pattern)) {
    handlers.set(pattern, new Set());
  }
  handlers.get(pattern).add(handler);
  return () => handlers.get(pattern)?.delete(handler);
}

/**
 * Run a task on the serialized dispatch queue, after all previously emitted events have settled.
 * Used by the realtime store so a reconnect resync stays ordered ahead of live events.
 */
export function enqueue(task) {
  const queuedIn = session;
  queue = queue.then(() => (queuedIn === session ? task() : undefined)).catch(() => {});
  return queue;
}

/**
 * Start a new workspace session, when a workspace is opened or left. Dispatches still waiting in the
 * queue are skipped, as are the remaining handlers of the one running, and stores drop the results
 * of requests started in an older session (`workspaceSession()` before and after their await).
 */
export function startWorkspaceSession() {
  session++;
}

export function workspaceSession() {
  return session;
}

/**
 * Emit an event. Handlers run sequentially (in registration order, but handlers must not rely on
 * that - see the self-containment rule above), after all previously emitted events have fully
 * settled. Returns a promise that settles once all handlers ran; emitters normally
 * fire-and-forget it. Never rejects — handler errors go to the error handler.
 *
 * Never `await emit()` from inside an event handler: the emitted event is queued behind the
 * currently dispatching one, so awaiting it deadlocks the queue. Un-awaited reentrant emits are
 * fine and run after the current event completes.
 *
 * `source` defaults to `'local'`; only the realtime store overrides it when forwarding
 * WebSocket events.
 *
 * @param {string} type One of the `EVENTS` values.
 * @param {Partial<WorkspaceEvent>} payload
 */
export function emit(type, payload = {}) {
  const event = { ts: new Date().toISOString(), source: 'local', ...payload, type };
  return enqueue(async () => {
    const dispatchedIn = session;
    for (const [pattern, set] of handlers) {
      if (!matches(pattern, type)) {
        continue;
      }
      for (const handler of [...set]) {
        if (dispatchedIn !== session) {
          return;
        }
        try {
          await handler(event);
        } catch (error) {
          onError(error, type);
        }
      }
    }
  });
}

import { defineStore } from 'pinia';
import router from '@/router';

import { useAuthStore } from './auth';
import { useCommentsStore } from './comments';
import { useEditorStore } from './editor';
import { useFilesStore } from './files';
import { useNotificationsStore } from './notifications';
import { usePreviewStore } from './preview';
import { useProposalStore } from './proposal';
import { useRealtimeStore } from './realtime';
import { useShareStore } from './share';
import { useTypesStore } from './types';

import { EVENTS, on, startWorkspaceSession, workspaceSession } from '@/services/events';
import commentService from '@/services/comment.service';
import workspaceService from '@/services/workspace.service';

// What the user's stream tells the list; other events on it, e.g. future notifications, aren't for the list
const LIST_REMOVALS = new Set([EVENTS.WORKSPACE_DELETED, EVENTS.COLLABORATOR_REVOKED]);
const LIST_CHANGES = new Set([
  EVENTS.WORKSPACE_CREATED,
  EVENTS.WORKSPACE_UPDATED,
  EVENTS.WORKSPACE_ARCHIVED,
  EVENTS.COLLABORATOR_ADDED,
  EVENTS.COLLABORATOR_UPDATED,
]);
// What changes the unread counts on the cards
const UNREAD_CHANGES = new Set([
  EVENTS.THREAD_CREATED,
  EVENTS.THREAD_UPDATED,
  EVENTS.THREAD_DELETED,
  EVENTS.THREAD_READ,
]);
// Tasks of a queue run one at a time, so an older response can't undo a later change. Reset when
// the user's stream stops, so nothing of a logged-out user is applied or blocks the queues.
function createQueue() {
  let last = Promise.resolve();
  return {
    add(task) {
      const run = last.then(task);
      last = run.catch(() => {});
      return run;
    },
    reset() {
      last = Promise.resolve();
    },
  };
}

// List loads and events
const listQueue = createQueue();
// Saves of the preview selection, which don't wait for the list
const selectionQueue = createQueue();
let queueGeneration = 0;
// A reload of the unread counts waits in the list queue, so a burst of events shares it
let unreadPending = false;

/** The number of unread comment threads by workspace id. */
const toUnreadThreads = (unread) =>
  Object.fromEntries(unread.map((entry) => [entry.workspace_id, entry.unread_threads]));

/** The user's workspaces, and the number of unread comment threads by workspace id. */
async function fetchList() {
  const [workspaces, unread] = await Promise.all([
    workspaceService.fetchWorkspaces(),
    // Only a hint on the cards, so the list shows without it
    commentService.unreadCounts().catch((error) => {
      console.error('Failed to load the unread comment threads:', error);
      return [];
    }),
  ]);
  return { workspaces, unreadThreads: toUnreadThreads(unread) };
}

function sameList(a, b) {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

export const useWorkspacesStore = defineStore('workspaces', {
  state: () => ({
    // What the current workspace can select for its preview, e.g. its PFS
    selectionOptions: [],
    // List of all workspaces
    workspaces: [],
    isLoading: false,
    // The last load of the list failed, so an empty list doesn't mean the user has no workspaces
    loadFailed: false,
    // The number of unread comment threads by workspace id, for those with any
    unreadThreads: {},
    // A single workspace being viewed/edited
    currentWorkspace: null,
    // How its branch compares with ceos-org/ceos-ard, from the owner's last sync
    upstream: null,
    isCreating: false,
    isWorkspaceLoading: {},
  }),

  getters: {
    isArchived: (state) => {
      return state.currentWorkspace?.status === 'archived' || false;
    },

    // "owner" | "comment" | "readonly" | undefined (not yet loaded)
    viewerRole: (state) => {
      return state.currentWorkspace?.viewer_role;
    },

    isOwner: (state) => {
      return state.currentWorkspace?.viewer_role === 'owner';
    },

    // The owner and commenters write comments; nobody while the workspace is archived
    canComment() {
      return ['owner', 'comment'].includes(this.viewerRole) && !this.isArchived;
    },

    // Only the owner edits, and nobody while the workspace is archived or the role is still
    // unknown, so nothing ever renders as editable before the workspace has loaded.
    isReadOnly() {
      if (!this.viewerRole) return true;
      return this.viewerRole !== 'owner' || this.isArchived;
    },
  },

  actions: {
    async fetchWorkspaces() {
      this.isLoading = true;
      this.resetCurrentWorkspace();

      try {
        await listQueue.add(async () => {
          const list = await fetchList();
          this.workspaces = list.workspaces;
          this.unreadThreads = list.unreadThreads;
        });
        this.loadFailed = false;
      } catch (error) {
        this.loadFailed = true;
        throw error;
      } finally {
        this.isLoading = false;
      }
    },

    async createWorkspace(workspaceData) {
      this.isCreating = true;

      try {
        const newWorkspace = await workspaceService.createWorkspace(workspaceData);
        this.workspaces.unshift(newWorkspace);

        return newWorkspace;
      } finally {
        this.isCreating = false;
      }
    },

    async updateWorkspace(workspaceId, workspaceData) {
      this.isWorkspaceLoading[workspaceId] = true;

      try {
        const updatedWorkspace = await workspaceService.updateWorkspace(workspaceId, workspaceData);
        this.applyWorkspace(updatedWorkspace);
        return updatedWorkspace;
      } finally {
        this.isWorkspaceLoading[workspaceId] = false;
      }
    },

    // The loading flag unmounts the editor panes, so the in-editor updates below don't set it
    // (toggleWorkspaceStatus is the exception: reactivating via the ArchivedDialog remounts).

    /** Save the owner's preview selection, e.g. PFS; viewers follow it. Null when nothing was saved. */
    updateWorkspaceSelection(workspaceId, selection) {
      const generation = queueGeneration;
      return selectionQueue.add(async () => {
        // Compared once earlier saves are done, so picking the previous selection again is saved too
        const current = this.currentWorkspace;
        const isSaved = current?.id === workspaceId && sameList(current.selection ?? [], selection);
        if (generation !== queueGeneration || isSaved) {
          return null;
        }
        const updatedWorkspace = await workspaceService.updateWorkspace(workspaceId, { selection });
        if (generation !== queueGeneration) {
          return null;
        }
        this.applyWorkspace(updatedWorkspace);
        return updatedWorkspace;
      });
    },

    /** The current workspace reloaded; null without one, or when another session started meanwhile. */
    async refreshCurrentWorkspace() {
      const workspaceId = this.currentWorkspace?.id;
      if (!workspaceId) {
        return null;
      }
      const started = workspaceSession();
      const workspace = await workspaceService.getWorkspace(workspaceId);
      if (started !== workspaceSession()) {
        return null;
      }
      this.applyWorkspace(workspace);
      return workspace;
    },

    /** The list reloaded without leaving the open workspace, while it is shown. */
    async refreshWorkspaces() {
      if (router.currentRoute.value.name !== 'workspaces') {
        return;
      }
      try {
        await listQueue.add(async () => {
          const list = await fetchList();
          this.workspaces = list.workspaces;
          this.unreadThreads = list.unreadThreads;
        });
        // A failed refresh keeps the last list, so only a successful one changes the flag
        this.loadFailed = false;
      } catch (error) {
        console.error('Error refreshing the workspaces:', error);
      }
    },

    /** A change to the user's workspaces from their stream; the list refetches when it is shown. */
    applyListEvent(event) {
      if (UNREAD_CHANGES.has(event.type)) {
        return this.refreshUnread();
      }
      if (!LIST_REMOVALS.has(event.type) && !LIST_CHANGES.has(event.type)) {
        return Promise.resolve();
      }
      const generation = queueGeneration;
      return listQueue
        .add(() => this._applyListEvent(event, generation))
        .catch((error) => console.error('Error applying a change to the workspaces:', error));
    },

    /** The unread counts reloaded while the list is shown; it reloads them anyway when shown again. */
    refreshUnread() {
      if (unreadPending || router.currentRoute.value.name !== 'workspaces') {
        return Promise.resolve();
      }
      unreadPending = true;
      const generation = queueGeneration;
      return listQueue
        .add(async () => {
          // Events from now on may come after this response, so they queue another reload
          unreadPending = false;
          if (generation !== queueGeneration) {
            return;
          }
          const unread = await commentService.unreadCounts();
          if (generation === queueGeneration) {
            this.unreadThreads = toUnreadThreads(unread);
          }
        })
        .catch((error) => console.error('Error refreshing the unread comment threads:', error));
    },

    resetQueues() {
      unreadPending = false;
      queueGeneration++;
      listQueue.reset();
      selectionQueue.reset();
    },

    async _applyListEvent({ type, workspace_id: workspaceId }, generation) {
      if (generation !== queueGeneration) {
        return;
      }
      const remove = () => {
        this.workspaces = this.workspaces.filter((w) => w.id !== workspaceId);
      };
      if (LIST_REMOVALS.has(type)) {
        remove();
        return;
      }
      const shown = () => router.currentRoute.value.name === 'workspaces';
      // Elsewhere, only a new share is worth telling
      if (!shown() && type !== EVENTS.COLLABORATOR_ADDED) {
        return;
      }
      let workspace;
      try {
        workspace = await workspaceService.getWorkspace(workspaceId);
      } catch (error) {
        if (generation === queueGeneration && (error.status === 403 || error.status === 404)) {
          remove();
        }
        return;
      }
      if (generation !== queueGeneration) {
        return;
      }
      if (type === EVENTS.COLLABORATOR_ADDED) {
        useNotificationsStore().info(`"${workspace.title}" was shared with you.`);
      }
      if (shown()) {
        const index = this.workspaces.findIndex((w) => w.id === workspace.id);
        if (index === -1) {
          this.workspaces.unshift(workspace);
        } else {
          this.workspaces[index] = workspace;
        }
      }
    },

    applyWorkspace(workspace) {
      const index = this.workspaces.findIndex((w) => w.id === workspace.id);
      if (index !== -1) {
        this.workspaces[index] = workspace;
      }
      if (this.currentWorkspace?.id === workspace.id) {
        this.currentWorkspace = workspace;
      }
    },

    async toggleWorkspaceStatus(workspaceId) {
      this.isWorkspaceLoading[workspaceId] = true;

      try {
        // Fall back to currentWorkspace: `workspaces` is only populated by the list view, so
        // on a reload or a deep link straight into the editor it is empty and this would
        // throw before ever reaching the server.
        const workspace =
          this.workspaces.find((w) => w.id === workspaceId) ??
          (this.currentWorkspace?.id === workspaceId ? this.currentWorkspace : null);
        if (!workspace) {
          throw new Error('Workspace not found');
        }

        const newStatus = workspace.status === 'active' ? 'archived' : 'active';
        const updatedWorkspace = await workspaceService.toggleWorkspaceStatus(
          workspaceId,
          newStatus,
        );
        this.applyWorkspace(updatedWorkspace);
        return updatedWorkspace;
      } finally {
        this.isWorkspaceLoading[workspaceId] = false;
      }
    },

    async deleteWorkspace(workspaceId) {
      this.isWorkspaceLoading[workspaceId] = true;

      try {
        await workspaceService.deleteWorkspace(workspaceId);

        // Remove from local state
        this.workspaces = this.workspaces.filter((w) => w.id !== workspaceId);

        // Clear currentWorkspace if it matches
        if (this.currentWorkspace?.id === workspaceId) {
          this.resetCurrentWorkspace();
        }
      } finally {
        this.isWorkspaceLoading[workspaceId] = false;
      }
    },

    async fetchSelectionOptions(workspaceId) {
      const options = await workspaceService.fetchSelectionOptions(workspaceId);
      // A late answer must not land in the workspace opened meanwhile
      if (this.currentWorkspace?.id === workspaceId) {
        this.selectionOptions = options;
      }
    },

    async getWorkspace(workspaceId) {
      this.isWorkspaceLoading[workspaceId] = true;

      const started = workspaceSession();
      try {
        const workspace = await workspaceService.getWorkspace(workspaceId);
        if (started === workspaceSession()) {
          this.currentWorkspace = workspace;
        }
        return workspace;
      } finally {
        this.isWorkspaceLoading[workspaceId] = false;
      }
    },

    async syncWorkspace(workspaceId) {
      const started = workspaceSession();
      const result = await workspaceService.syncWorkspace(workspaceId);
      // A late answer must not land in a workspace opened meanwhile, not even the same one reopened
      if (started === workspaceSession()) {
        this.upstream = result?.upstream ?? null;
      }
      return result;
    },

    /**
     * Drop the previous workspace's state when a view opens another one, however it was reached.
     * @returns {boolean} whether it is another workspace
     */
    enterWorkspace(workspaceId) {
      if (this.currentWorkspace?.id === workspaceId) {
        return false;
      }
      startWorkspaceSession();
      this.upstream = null;
      useCommentsStore().reset();
      useEditorStore().reset();
      useFilesStore().reset();
      usePreviewStore().reset();
      useProposalStore().reset();
      return true;
    },

    /** No workspace is open any more, e.g. back on the list (also by the browser's back button). */
    resetCurrentWorkspace() {
      startWorkspaceSession();
      this.currentWorkspace = null;
      this.upstream = null;
      this.selectionOptions = [];
    },

    /** Drop every per-workspace store and return to the workspace list. */
    leaveWorkspace() {
      startWorkspaceSession();
      useRealtimeStore().reset();
      useCommentsStore().reset();
      useEditorStore().reset();
      useFilesStore().reset();
      useNotificationsStore().reset();
      usePreviewStore().reset();
      useProposalStore().reset();
      useShareStore().reset();
      this.resetCurrentWorkspace();
      router.push({ name: 'workspaces' }).catch(() => {});
    },
  },
});

// Events after which the selection options may have changed, e.g. a new PFS folder
const OPTIONS_AFFECTING_EVENTS = new Set([
  EVENTS.FILE_CREATED,
  EVENTS.FILE_RENAMED,
  EVENTS.FILE_DELETED,
  EVENTS.FILE_REVERTED,
]);

let listenersRegistered = false;

/**
 * React to workspace events: refresh the selection options when files are added or removed, refetch
 * the workspace when the owner changed it, and leave the workspace when access is lost.
 */
export function registerWorkspacesEventListeners() {
  if (listenersRegistered) {
    return;
  }
  listenersRegistered = true;

  on('file.*', async (event) => {
    if (!OPTIONS_AFFECTING_EVENTS.has(event.type) || !useTypesStore().currentType?.selection) {
      return;
    }
    const workspaces = useWorkspacesStore();
    const workspaceId = workspaces.currentWorkspace?.id;
    if (workspaceId) {
      await workspaces.fetchSelectionOptions(workspaceId);
    }
  });

  on(EVENTS.WORKSPACE_ARCHIVED, async () => {
    await useWorkspacesStore().refreshCurrentWorkspace();
  });

  // Title, description, selection or status changed by the owner; the selection is the owner's
  // preview, which every viewer (and the owner's other tabs) follows.
  on(EVENTS.WORKSPACE_UPDATED, async (event) => {
    const workspace = await useWorkspacesStore().refreshCurrentWorkspace();
    if (workspace && event.fields?.includes('selection')) {
      usePreviewStore().requestPreviewRefresh({ fetchOnly: true });
    }
  });

  // This user's mode changed, by the owner or by redeeming a share link in another tab;
  // viewer_role on the refetched workspace drives the UI
  on(EVENTS.COLLABORATOR_UPDATED, async (event) => {
    if (await useWorkspacesStore().refreshCurrentWorkspace()) {
      useNotificationsStore().info(
        event.actor_user_id === useAuthStore().userId
          ? 'A share link gave you more access to this workspace.'
          : 'The owner changed your access to this workspace.',
      );
    }
  });

  // Files changed on disk beyond the single-file events. The tab that triggered the sync refreshes
  // inline and is filtered by the server; every other client refreshes here. The preview is
  // untouched by a sync; the owner's rebuild arrives as preview.generated.
  on(EVENTS.WORKSPACE_SYNCED, async () => {
    useNotificationsStore().info('The workspace was updated with the latest changes from GitHub.');
    await useEditorStore().refreshAfterRemoteUpdate();
  });

  // Access is gone (terminal event, or a handshake refused with 4003): leave, then warn (leaving
  // clears the notifications).
  const handleAccessLost = () => {
    useWorkspacesStore().leaveWorkspace();
    useNotificationsStore().warning(
      'Your access to this workspace has changed. Returning to your workspaces.',
    );
  };
  on(EVENTS.COLLABORATOR_REVOKED, handleAccessLost);
  on(EVENTS.WORKSPACE_DELETED, handleAccessLost);
  on(EVENTS.REALTIME_ACCESS_LOST, handleAccessLost);
}

import { defineStore } from 'pinia';

import { useAuthStore } from './auth';
import { useWorkspacesStore } from './workspaces';

import { EVENTS, on, workspaceSession } from '@/services/events';
import commentService from '@/services/comment.service';

// The filters of the comments pane, besides `paths`; `null` doesn't filter
const getDefaultFilters = () => ({
  query: '',
  // Only open threads, unless resolved ones are included
  resolved: false,
  participation: null,
  outdated: false,
});

const getDefaults = () => ({
  // The threads of the current workspace, newest first
  threads: [],
  isLoading: false,
  loaded: false,
  // The last load failed; shown while nothing was loaded
  loadFailed: false,
  // When the user last read each thread, by thread id
  reads: {},
  // Unsent replies by thread id, kept while their thread isn't shown
  drafts: {},
  filters: getDefaultFilters(),
  // The side pane shows the files or the comments; `paths` limits the comments to files or folders
  pane: 'files',
  paths: [],
});

const getWorkspaceId = () => useWorkspacesStore().currentWorkspace?.id;

// Reloads and live updates overlap, and responses can arrive late: keep what changed meanwhile.
let latestLoad = 0;
let revision = 0;
const changedAt = new Map(); // thread id -> revision of its last local change
const deleted = new Set();

// `outdated` changes with the files, not `updated_at`: reloads take equal versions, upserts don't
const isNewer = (thread, than) => !than || thread.updated_at >= than.updated_at;
const isNewerVersion = (thread, than) => thread.updated_at > than.updated_at;

function touch(threadId) {
  changedAt.set(threadId, ++revision);
}

/** Whether the user wrote a comment: by GitHub ID like the server, by user ID while it's unknown. */
export function isOwnAuthor(author) {
  const { githubId, userId } = useAuthStore();
  return githubId ? author?.github_id === githubId : author?.user_id === userId;
}

/** Threads the user started or replied to. */
export const isMine = (thread) =>
  isOwnAuthor(thread.created_by) || thread.comments.some((comment) => isOwnAuthor(comment.author));

/** Whether the path, an author or a comment of the thread contains `query` (lower case). */
const matchesQuery = (thread, query) =>
  [
    thread.path,
    // Deleted comments still show their author
    ...thread.comments.flatMap((comment) => [
      comment.author.username,
      comment.deleted ? null : comment.body,
    ]),
  ].some((text) => text?.toLowerCase().includes(query));

/** Whether `path` is `base` itself or lies in the folder `base`. */
export const isWithin = (path, base) => path === base || path.startsWith(`${base}/`);

/** Per filter group: the test a thread must pass, or null while the group doesn't filter. */
const FILTER_TESTS = {
  status: ({ filters }) => !filters.resolved && ((thread) => thread.status === 'open'),
  participation: ({ filters }) =>
    filters.participation &&
    ((thread) => isMine(thread) === (filters.participation === 'participated')),
  outdated: ({ filters }) => filters.outdated && ((thread) => thread.outdated),
  paths: ({ paths }) =>
    paths.length > 0 && ((thread) => paths.some((path) => isWithin(thread.path, path))),
};

export const useCommentsStore = defineStore('comments', {
  state: () => getDefaults(),

  getters: {
    /** The threads that match the search and every filter group except `except`. */
    matching: (state) => (except) => {
      const query = state.filters.query?.trim().toLowerCase();
      const tests = Object.entries(FILTER_TESTS)
        .filter(([group]) => group !== except)
        .map(([, test]) => test(state))
        .filter(Boolean);
      return state.threads.filter(
        (thread) => (!query || matchesQuery(thread, query)) && tests.every((test) => test(thread)),
      );
    },

    /** The threads the comments pane shows. */
    shownThreads() {
      return this.matching(null);
    },

    /** The number of filter groups that differ from their default, not counting the search. */
    filterCount: (state) => {
      const defaults = getDefaultFilters();
      return [
        state.filters.resolved !== defaults.resolved,
        state.filters.participation !== defaults.participation,
        state.filters.outdated !== defaults.outdated,
        state.paths.length > 0,
      ].filter(Boolean).length;
    },

    isFiltered() {
      return this.filterCount > 0 || Boolean(this.filters.query?.trim());
    },

    openThreads: (state) =>
      state.threads.filter((thread) => thread.status === 'open' && !thread.outdated),

    /** The open threads the comments list shows, also those of missing files. */
    openThreadCount: (state) => state.threads.filter((thread) => thread.status === 'open').length,

    /** The number of open threads on a file, or on the files in a folder. */
    openCount() {
      return (path, includeOutdated = false) =>
        this.threads.filter(
          (thread) =>
            thread.status === 'open' &&
            (includeOutdated || !thread.outdated) &&
            isWithin(thread.path, path),
        ).length;
    },

    /** Whether the thread is open and someone else commented on it since the user last read it. */
    isUnread() {
      const { githubId, userId } = useAuthStore();
      // By GitHub ID like the server, while it is known
      const isOwn = (author) =>
        githubId ? author?.github_id === githubId : author?.user_id === userId;
      return (thread) => {
        const read = this.reads[thread.id] ? Date.parse(this.reads[thread.id]) : 0;
        return (
          thread.status === 'open' &&
          thread.comments.some(
            (comment) =>
              !comment.deleted && !isOwn(comment.author) && Date.parse(comment.created_at) > read,
          )
        );
      };
    },

    unreadCount() {
      return this.threads.filter(this.isUnread).length;
    },
  },

  actions: {
    /** (Re)load the threads of the current workspace. */
    async load() {
      const workspaceId = getWorkspaceId();
      if (!workspaceId) {
        return;
      }
      const started = workspaceSession();
      const load = ++latestLoad;
      const since = revision;
      this.isLoading = true;
      try {
        const [threads, reads] = await Promise.all([
          commentService.listThreads(workspaceId),
          commentService.listReads(workspaceId),
        ]);
        if (started === workspaceSession() && load === latestLoad) {
          this.threads = this.merge(threads, since);
          for (const read of reads) {
            this.noteRead(read.thread_id, read.read_at);
          }
          this.loaded = true;
          this.loadFailed = false;
        }
      } catch (error) {
        if (started === workspaceSession() && load === latestLoad) {
          this.loadFailed = true;
        }
        throw error;
      } finally {
        if (started === workspaceSession() && load === latestLoad) {
          this.isLoading = false;
        }
      }
    },

    /** Reload without waiting: the list shows when it fails. */
    reload() {
      this.load().catch((error) => console.error('Failed to reload the comments:', error));
    },

    setDraft(threadId, body) {
      if (body) {
        this.drafts[threadId] = body;
      } else {
        delete this.drafts[threadId];
      }
    },

    /** A loaded list, keeping the threads that changed here since revision `since`. */
    merge(loaded, since) {
      const changed = (id) => (changedAt.get(id) ?? 0) > since;
      const local = new Map(this.threads.map((thread) => [thread.id, thread]));
      const merged = loaded
        .filter((thread) => !deleted.has(thread.id))
        .map((thread) => {
          const mine = local.get(thread.id);
          return changed(thread.id) && mine && !isNewer(thread, mine) ? mine : thread;
        });
      const added = this.threads.filter(
        (thread) => changed(thread.id) && !merged.some((other) => other.id === thread.id),
      );
      return [...added, ...merged];
    },

    showFiles() {
      this.pane = 'files';
    },

    /** Switch the side pane to the comments, of one file or folder, or of the whole workspace. */
    showComments(path = null) {
      // All open comments there, also when other filters were set
      this.filters = getDefaultFilters();
      this.pane = 'comments';
      this.paths = path ? [path] : [];
    },

    /** Add a thread, or replace it with a newer version. */
    upsert(thread) {
      if (deleted.has(thread.id)) {
        return;
      }
      const index = this.threads.findIndex((existing) => existing.id === thread.id);
      if (index === -1) {
        this.threads.unshift(thread);
      } else if (isNewerVersion(thread, this.threads[index])) {
        this.threads[index] = thread;
      } else {
        return;
      }
      touch(thread.id);
    },

    remove(threadId) {
      deleted.add(threadId);
      touch(threadId);
      this.threads = this.threads.filter((thread) => thread.id !== threadId);
      delete this.drafts[threadId];
    },

    /** The file filter follows a renamed file or folder. */
    movePath(oldPath, newPath) {
      if (!oldPath || !newPath) {
        return;
      }
      this.paths = this.paths.map((path) =>
        isWithin(path, oldPath) ? newPath + path.slice(oldPath.length) : path,
      );
    },

    /** Reset the filters to their defaults, keeping the search. */
    clearFilters() {
      this.paths = [];
      this.filters = { ...getDefaultFilters(), query: this.filters.query };
    },

    /** Run a request that answers with a thread (or null when it was deleted) and apply it. */
    async apply(threadId, request, workspaceId = getWorkspaceId()) {
      const started = workspaceSession();
      const thread = await request(workspaceId);
      if (started !== workspaceSession()) {
        return thread;
      }
      if (thread) {
        this.upsert(thread);
      } else {
        this.remove(threadId);
      }
      return thread;
    },

    async createThread(path, body, workspaceId = getWorkspaceId()) {
      return this.apply(
        null,
        (workspaceId) => commentService.createThread(workspaceId, path, body),
        workspaceId,
      );
    },

    async setStatus(thread, status) {
      return this.apply(thread.id, (workspaceId) =>
        commentService.setThreadStatus(workspaceId, thread.id, status),
      );
    },

    async reply(thread, body) {
      const replied = await this.apply(thread.id, (workspaceId) =>
        commentService.addComment(workspaceId, thread.id, body),
      );
      // The server marks the thread read for its author
      if (replied) {
        this.noteRead(replied.id, replied.updated_at);
      }
      return replied;
    },

    /** Mark a thread read, as the user has seen it. */
    async markRead(thread) {
      const workspaceId = getWorkspaceId();
      if (!workspaceId || !this.isUnread(thread)) {
        return;
      }
      const started = workspaceSession();
      // Read up to the newest comment shown, right away so it isn't marked twice. Not the browser's
      // clock, which can differ from the server's; the server's read time replaces it.
      const newest = Math.max(...thread.comments.map((comment) => Date.parse(comment.created_at)));
      const pending = new Date(newest).toISOString();
      this.reads[thread.id] = pending;
      try {
        const read = await commentService.markRead(workspaceId, thread.id);
        if (started === workspaceSession() && this.reads[thread.id] === pending) {
          this.reads[thread.id] = read.read_at;
        }
      } catch (error) {
        // Stays read here instead of retrying while in view; the next load asks the server again
        console.error('Failed to mark the thread as read:', error);
      }
    },

    /** Keep the later of two read times, as responses can arrive late. */
    noteRead(threadId, readAt) {
      const known = this.reads[threadId];
      if (!known || Date.parse(readAt) > Date.parse(known)) {
        this.reads[threadId] = readAt;
      }
    },

    async editComment(thread, comment, body) {
      return this.apply(thread.id, (workspaceId) =>
        commentService.editComment(workspaceId, thread.id, comment.id, body),
      );
    },

    async deleteComment(thread, comment) {
      return this.apply(thread.id, (workspaceId) =>
        commentService.deleteComment(workspaceId, thread.id, comment.id),
      );
    },

    reset() {
      latestLoad++;
      changedAt.clear();
      deleted.clear();
      Object.assign(this, getDefaults());
    },
  },
});

// Events that can move a file, or make it disappear or come back: the server moves the threads
// along and computes `outdated`, so the threads are reloaded.
const FILE_EXISTENCE_EVENTS = [
  EVENTS.FILE_CREATED,
  EVENTS.FILE_DELETED,
  EVENTS.FILE_RENAMED,
  EVENTS.FILE_REVERTED,
  EVENTS.WORKSPACE_SYNCED,
  EVENTS.REALTIME_RESYNCED,
];

let listenersRegistered = false;

/** Apply other people's comment changes, and follow files that move or disappear. */
export function registerCommentsEventListeners() {
  if (listenersRegistered) {
    return;
  }
  listenersRegistered = true;

  // Only remote: this tab applies its own changes from the responses
  on(EVENTS.THREAD_CREATED, (event) => useCommentsStore().upsert(event.thread));
  on(EVENTS.THREAD_UPDATED, (event) => useCommentsStore().upsert(event.thread));
  on(EVENTS.THREAD_DELETED, (event) => useCommentsStore().remove(event.thread_id));
  on(EVENTS.THREAD_READ, ({ read }) => useCommentsStore().noteRead(read.thread_id, read.read_at));

  on(EVENTS.FILE_RENAMED, (event) => {
    useCommentsStore().movePath(event.old_path ?? event.path, event.file?.path);
  });
  on(EVENTS.FILE_REVERTED, (event) => {
    useCommentsStore().movePath(event.old_path, event.file?.path);
  });

  // Also retries a load that failed. Not awaited, so other updates don't wait for it
  for (const type of FILE_EXISTENCE_EVENTS) {
    on(type, () => useCommentsStore().reload());
  }

  // Saving a deleted file restores it
  on(EVENTS.FILE_SAVED, (event) => {
    const comments = useCommentsStore();
    if (comments.threads.some((thread) => thread.outdated && thread.path === event.path)) {
      comments.reload();
    }
  });
}

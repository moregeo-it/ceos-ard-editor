import { defineStore } from 'pinia';
import { nextTick } from 'vue';

import { useFilesStore } from './files';
import { useNotificationsStore } from './notifications';

import { supportVisualEditing } from '@/components/ide/editors/utils';

import { EVENTS, on, workspaceSession } from '@/services/events';
import fileService from '@/services/file.service';
import { useWorkspacesStore } from '@/stores/workspaces';
import { displayPath } from '@/utils/paths';

// The latest save per file path, which the next save of that file waits for
const savesInFlight = {};
let revealCount = 0;

const getDefaults = () => ({
  opened: [], // Opened files
  original: {}, // Original data per file path
  data: {}, // Editor data per file path
  changed: {}, // Changed status per file path
  saving: {}, // Saving status per file path
  active: null, // Currently active file
  // Files that use an open file, per path: {items, loading, failed, stale}
  usage: {},
  // The place to go to in an open file, `{ path, line, column }`, until its source code editor did
  reveal: null,
  // Text selected in an open file, to comment on: {path, selection} with `selection` as POST .../threads takes it
  selection: null,
  // The text of a thread to show in the editor of its file: {id, path, anchor, done}
  revealRequest: null,
});

export const useEditorStore = defineStore('editor', {
  state: () => getDefaults(),

  getters: {
    hasUnsavedChanges: (state) => {
      return state.opened.some((file) => state.changed[file.path]);
    },
  },

  actions: {
    /**
     * Open a file, or switch to it.
     * @param {{line?: number, column?: number}} [position] go to this place (from 1) in the source code editor
     */
    async show(path, forceSourceCodeEditor = false, position = null) {
      if (typeof path !== 'string' || path.length === 0) {
        return;
      }
      const files = useFilesStore();
      if (!path.startsWith('/')) {
        console.warn('File path should start with /. Prepending it automatically.');
        path = '/' + path;
      }
      const started = workspaceSession();
      let file = await files.loadFileContext(path);
      if (
        started !== workspaceSession() ||
        !file ||
        file.is_directory ||
        file.status === 'deleted'
      ) {
        return;
      }
      const index = this.opened.findIndex((f) => f.path === path);
      if (index === -1) {
        file = Object.assign({}, file);
        if (forceSourceCodeEditor) {
          file.forceSourceCodeEditor = true;
        }
        this.opened.push(file);
      } else {
        file = Object.assign({}, this.opened[index], file);
        const isVisual = !file.forceSourceCodeEditor && supportVisualEditing(file, this.data[path]);
        if (forceSourceCodeEditor && isVisual) {
          if (this.changed[path]) {
            useNotificationsStore().warning(
              `${displayPath(path)} is open in the visual editor with unsaved changes. ` +
                'Save or discard them first, then open it in the source code editor again.',
            );
          } else {
            file.forceSourceCodeEditor = true;
          }
        }
        this.opened[index] = file;
      }
      this.active = file;
      if (position?.line) {
        this.reveal = { path, line: position.line, column: position.column ?? 1 };
      }
      // Not awaited: the usage can take a while, the tab shows it once loaded
      this.loadUsage(path);
      if (this.original[path] === undefined) {
        await this.sync(path);
      }
    },
    /**
     * Open the file of a thread on text and show the text: in the form, if it shows the field,
     * otherwise in the source code editor. The editors handle the request and mark it `done`, once
     * its tab is shown: an editor in a hidden tab can't scroll.
     */
    async revealThread(thread) {
      const id = ++revealCount;
      const started = workspaceSession();
      await this.show(thread.path);
      await nextTick();
      if (id === revealCount && started === workspaceSession()) {
        this.revealRequest = { id, path: thread.path, anchor: thread.anchor, done: false };
      }
    },
    /** Remember the text selected in an editor, or that nothing is selected there anymore. */
    setSelection(path, selection) {
      if (selection) {
        this.selection = { path, selection };
      } else if (this.selection?.path === path) {
        this.selection = null;
      }
    },
    /** Load the usage of an open file that tracks it, unless it is loaded and still current. */
    async loadUsage(path, { force = false } = {}) {
      const file = this.opened.find((f) => f.path === path);
      const current = this.usage[path];
      if (!file?.tracks_usage || current?.loading || (current && !current.stale && !force)) {
        return;
      }
      this.usage[path] = {
        items: current?.items ?? null,
        loading: true,
        failed: false,
        stale: false,
      };
      const pending = this.usage[path];
      let entry;
      try {
        const { usage } = await fileService.loadFileUsage(
          useWorkspacesStore().currentWorkspace?.id,
          path,
        );
        entry = { items: usage, loading: false, failed: false, stale: false };
      } catch {
        entry = { items: null, loading: false, failed: true, stale: false };
      }
      // Not if the tab was closed, reopened, renamed or the workspace left meanwhile
      if (this.usage[path] !== pending) {
        return;
      }
      // A change while it loaded leaves it stale
      entry.stale = pending.stale;
      this.usage[path] = entry;
    },
    /** The workspace changed: the usage of every open file may have, reloaded when it's shown again. */
    invalidateUsage() {
      for (const entry of Object.values(this.usage)) {
        entry.stale = true;
      }
    },
    /** Load an open file from the server, unless the tab was closed or typed into meanwhile. */
    async sync(path) {
      if (!this.opened.find((f) => f.path === path)) {
        return;
      }
      const started = workspaceSession();
      const before = this.data[path];
      const data = await useFilesStore().load(path);
      const isBinary = data.type.startsWith('image/') || data.type === 'application/pdf';
      const content = isBinary ? data : await data.text();
      // Edits typed while it loaded become unsaved changes instead of being overwritten
      if (
        started !== workspaceSession() ||
        !this.opened.some((f) => f.path === path) ||
        this.data[path] !== before
      ) {
        return;
      }
      this.original[path] = content;
      this.data[path] = content;
      this.changed[path] = false;
      this.saving[path] = false;
    },
    async applyEdits(path, content) {
      this.data[path] = content;
      this.changed[path] = this.original[path] !== content;
    },
    /** One save per file at a time: a later save waits, then sends the content as it is by then. */
    async save(path) {
      const started = workspaceSession();
      const previous = savesInFlight[path];
      const current = (async () => {
        await previous;
        if (started !== workspaceSession() || !this.changed[path]) {
          return false;
        }
        this.saving[path] = true;
        try {
          const data = this.data[path];
          // Preview regeneration happens via the `file.saved` event files.save() emits.
          await useFilesStore().save(path, data);
          if (started === workspaceSession()) {
            this.original[path] = data;
            // Edits typed during the save stay unsaved
            this.changed[path] = this.data[path] !== data;
          }
          return true;
        } catch (error) {
          return error;
        } finally {
          if (started === workspaceSession()) {
            this.saving[path] = false;
          }
        }
      })();
      savesInFlight[path] = current;
      const result = await current;
      if (savesInFlight[path] === current) {
        delete savesInFlight[path];
      }
      return result;
    },
    async saveAll() {
      const savePromises = this.opened.map((file) => this.save(file.path));
      return await Promise.all(savePromises);
    },
    close(path) {
      const index = this.opened.findIndex((f) => f.path === path);
      if (index !== -1) {
        this.opened.splice(index, 1);
        delete this.original[path];
        delete this.data[path];
        delete this.changed[path];
        delete this.usage[path];
        if (this.reveal?.path === path) {
          this.reveal = null;
        }
        this.setSelection(path, null);
      }
      if (this.active && this.active.path === path) {
        // Open the tab on the right, or the last one if there is none
        if (this.opened.length === 0) {
          this.active = null;
        } else if (index < this.opened.length) {
          this.active = this.opened[index];
        } else {
          this.active = this.opened[this.opened.length - 1];
        }
      }
    },

    /**
     * Remote changes were merged in, so files may have changed at any depth: reload the file
     * tree in place and the open tabs. Tabs with unsaved changes are left untouched, warned
     * about (naming `source` as what they missed), and their paths returned.
     */
    async refreshAfterRemoteUpdate({ source = 'the changes from GitHub' } = {}) {
      this.invalidateUsage();
      const started = workspaceSession();
      await useFilesStore().reloadTree();
      if (started !== workspaceSession()) {
        return [];
      }
      const skipped = await this.resyncOpenFiles();
      if (skipped.length && started === workspaceSession()) {
        useNotificationsStore().warning(
          `These open files keep your unsaved changes and were not updated with ${source}: ` +
            skipped.join(', '),
        );
      }
      return skipped;
    },

    /**
     * Reload open files after the workspace content changed underneath the editor, e.g. because
     * remote changes were merged in. Returns the paths that were left untouched because they
     * have unsaved changes, so the caller can point the user at them.
     */
    async resyncOpenFiles() {
      const files = useFilesStore();
      const started = workspaceSession();
      const skipped = [];

      for (const file of [...this.opened]) {
        const path = file.path;

        try {
          // Never overwrite unsaved work with the updated content, including edits typed meanwhile
          if (!this.changed[path]) {
            await this.sync(path);
          }
          if (this.changed[path]) {
            skipped.push(path);
          }
          // Also repopulates the files store, which the tabs read their state from
          const context = await files.loadFileContext(path);
          if (started !== workspaceSession()) {
            return skipped; // The workspace was left meanwhile
          }
          const index = this.opened.findIndex((f) => f.path === path);
          if (index !== -1) {
            this.opened[index] = Object.assign({}, this.opened[index], context);
            if (this.active?.path === path) {
              this.active = this.opened[index];
            }
          }
        } catch {
          // The file is gone from the updated workspace. Keep tabs with unsaved changes open so
          // the user decides what to do with them, as for a locally deleted file.
          if (!this.changed[path] && started === workspaceSession()) {
            this.close(path);
          }
        }
      }

      return skipped;
    },

    async onFileCreated(fileData) {
      // Show newly created files (not directories)
      if (fileData && !fileData.is_directory) {
        await this.show(fileData.path);
      }
    },

    /**
     * Close a deleted file's tab only when it has no local unsaved changes.
     * A dirty tab is kept open so the user can close it themselves via the
     * tab's close button, which warns before discarding changes.
     */
    closeUnchangedFile(filePath) {
      if (!this.changed[filePath]) {
        return this.close(filePath);
      }
    },

    /**
     * React to a deleted file. Close its tab if there are no unsaved changes;
     * otherwise keep it open (regardless of whether the delete is revertible)
     * so the user closes it themselves via the tab's close button.
     */
    async onFileDeleted(filePath) {
      await this.closeUnchangedFile(filePath);
    },

    /**
     * React to a deleted folder. Close every clean open tab underneath it;
     * tabs with unsaved changes stay open for the user to close manually.
     */
    async onFolderDeleted(folderPath) {
      const prefix = folderPath.endsWith('/') ? folderPath : `${folderPath}/`;
      const openUnderFolder = this.opened.filter((f) => f.path.startsWith(prefix));
      for (const file of openUnderFolder) {
        await this.closeUnchangedFile(file.path);
      }
    },

    /**
     * Handle file rename from files store.
     * Updates all editor state from old path to new path.
     */
    async onFileRenamed(oldPath, newFile) {
      const index = this.opened.findIndex((f) => f.path === oldPath);
      if (index === -1) {
        return; // File not open in editor
      }

      const newPath = newFile.path;

      // Update opened files array
      this.opened[index] = newFile;

      // Migrate state from old path to new path
      if (this.original[oldPath] !== undefined) {
        this.original[newPath] = this.original[oldPath];
        delete this.original[oldPath];
      }
      if (this.data[oldPath] !== undefined) {
        this.data[newPath] = this.data[oldPath];
        delete this.data[oldPath];
      }
      if (this.changed[oldPath] !== undefined) {
        this.changed[newPath] = this.changed[oldPath];
        delete this.changed[oldPath];
      }
      if (this.saving[oldPath] !== undefined) {
        this.saving[newPath] = this.saving[oldPath];
        delete this.saving[oldPath];
      }
      delete this.usage[oldPath];

      // Update active file reference if needed
      if (this.active && this.active.path === oldPath) {
        this.active = newFile;
      }

      // Not awaited, so that it doesn't hold up the next events
      this.loadTracksUsage(newPath);
    },
    /** Whether the usage is tracked depends on the path, which the event's snapshot doesn't say. */
    async loadTracksUsage(path) {
      const started = workspaceSession();
      let context;
      try {
        // Not through the files store, which would write a late response over a later rename or delete
        context = await fileService.loadFileContext(
          useWorkspacesStore().currentWorkspace?.id,
          path,
        );
      } catch {
        return;
      }
      const index = this.opened.findIndex((f) => f.path === path);
      if (started !== workspaceSession() || index === -1 || !context) {
        return;
      }
      this.opened[index] = { ...this.opened[index], tracks_usage: context.tracks_usage };
      if (this.active?.path === path) {
        this.active = this.opened[index];
        this.loadUsage(path);
      }
    },

    /**
     * Handle file revert from files store.
     * Reverts can restore deleted files, undo content changes, and undo renames.
     */
    async onFileReverted(oldPath, revertedFile) {
      const index = this.opened.findIndex((f) => f.path === oldPath);
      if (index === -1) {
        return; // File not open in editor
      }

      // The revert was a rename - update editor state accordingly
      const path = revertedFile.path;
      if (revertedFile.path !== oldPath) {
        await this.onFileRenamed(oldPath, revertedFile);
      } else {
        revertedFile = { ...revertedFile, tracks_usage: this.opened[index].tracks_usage };
        this.opened[index] = revertedFile;
        // Update active file reference if needed
        if (this.active && this.active.path === path) {
          this.active = revertedFile;
        }
      }

      if (this.changed[path]) {
        return; // File has changes, don't reload content from server
      }

      // Reload the file content from server. Use sync() so text blobs are decoded to strings -
      // assigning the raw Blob would make the editor treat a text file as an unsupported type.
      await this.sync(path);
    },

    reset() {
      Object.assign(this, getDefaults());
    },
  },
});

let listenersRegistered = false;

/**
 * React to workspace events with editor follow-ups (tabs, open-file state). Self-contained:
 * reads only the event payload and editor state, never the files tree.
 */
export function registerEditorEventListeners() {
  if (listenersRegistered) {
    return;
  }
  listenersRegistered = true;

  // Changes of files, including this tab's own, and events that may have been missed
  for (const type of [
    EVENTS.FILE_SAVED,
    EVENTS.FILE_CREATED,
    EVENTS.FILE_DELETED,
    EVENTS.FILE_RENAMED,
    EVENTS.FILE_REVERTED,
    EVENTS.WORKSPACE_SYNCED,
    EVENTS.REALTIME_RESYNCED,
  ]) {
    on(type, () => useEditorStore().invalidateUsage());
  }

  on(EVENTS.FILE_CREATED, async (event) => {
    // Only open a tab for files this user created - viewers shouldn't get tabs opened by others.
    if (event.source === 'local') {
      await useEditorStore().onFileCreated(event.file);
    }
  });

  on(EVENTS.FILE_SAVED, async (event) => {
    // A local save already holds the content; only remote saves need a re-sync of the open tab.
    if (event.source !== 'remote') {
      return;
    }
    const editor = useEditorStore();
    if (!editor.changed[event.path]) {
      await editor.sync(event.path); // no-op if the file isn't open
    }
    if (editor.changed[event.path]) {
      // Saved elsewhere by this user while this tab has unsaved edits (or got some while loading): keep them.
      useNotificationsStore().warning(
        `${displayPath(event.path)} was saved elsewhere; this tab keeps its unsaved changes.`,
      );
    }
  });

  on(EVENTS.FILE_DELETED, async (event) => {
    const editor = useEditorStore();
    if (event.file?.is_directory) {
      await editor.onFolderDeleted(event.path);
    } else {
      await editor.onFileDeleted(event.path);
    }
  });

  on(EVENTS.FILE_RENAMED, async (event) => {
    if (event.file?.path) {
      await useEditorStore().onFileRenamed(event.old_path ?? event.path, event.file);
    }
  });

  on(EVENTS.FILE_REVERTED, async (event) => {
    if (event.file?.path) {
      await useEditorStore().onFileReverted(event.old_path ?? event.path, event.file);
    }
  });
}

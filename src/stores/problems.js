import { defineStore } from 'pinia';

import { useTypesStore } from './types';
import { useWorkspacesStore } from './workspaces';

import { EVENTS, on, workspaceSession } from '@/services/events';
import previewService from '@/services/preview.service';
import { countProblems, problemPath, sameSelection, sortProblems } from '@/utils/problems';

// Responses can arrive late: only the latest load or report counts
let latest = 0;

const getDefaults = () => ({
  // The last report of each check, by check (`build`)
  reports: {},
});

export const useProblemsStore = defineStore('problems', {
  state: () => getDefaults(),

  getters: {
    // Only workspace types that build a document from the selection have a build report
    isAvailable: () => useTypesStore().currentType?.preview === 'build',
    build(state) {
      return (this.isAvailable && state.reports.build) || null;
    },
    buildProblems() {
      return sortProblems(this.build?.problems);
    },
    buildCounts() {
      return countProblems(this.build?.problems);
    },
    // The last build of the workspace's current selection failed
    buildFailed() {
      const selection = useWorkspacesStore().currentWorkspace?.selection ?? [];
      return (
        this.build?.status === 'failed' &&
        selection.length > 0 &&
        sameSelection(this.build.selection, selection)
      );
    },
    // The problems of a file, by its editor path
    forFile() {
      return (path) => this.buildProblems.filter((problem) => problemPath(problem) === path);
    },
  },

  actions: {
    async load() {
      const workspaceId = useWorkspacesStore().currentWorkspace?.id;
      if (!workspaceId || !this.isAvailable) {
        return;
      }
      const started = workspaceSession();
      const load = ++latest;
      const reports = await previewService.fetchProblems(workspaceId);
      if (started === workspaceSession() && load === latest) {
        this.reports = reports ?? {};
      }
    },

    /** Reload without waiting, e.g. on an event. */
    reload() {
      this.load().catch((error) => console.error('Failed to load the problems:', error));
    },

    /** The report of a failed build from its 422 response, until the problems are fetched. */
    setFailedBuild(selection, problems = []) {
      latest++;
      this.reports = {
        ...this.reports,
        build: { status: 'failed', finished: new Date().toISOString(), selection, problems },
      };
    },

    reset() {
      latest++;
      Object.assign(this, getDefaults());
    },
  },
});

let listenersRegistered = false;

export function registerProblemsEventListeners() {
  if (listenersRegistered) {
    return;
  }
  listenersRegistered = true;

  // Also to the tab that built. Not awaited, so other updates don't wait for it
  on(EVENTS.PROBLEMS_UPDATED, () => useProblemsStore().reload());
  on(EVENTS.REALTIME_RESYNCED, () => useProblemsStore().reload());
}

<template>
  <div class="d-flex flex-column fill-height">
    <div class="px-2 pt-2 flex-shrink-0">
      <v-text-field
        v-model="filters.query"
        :prepend-inner-icon="icons.search"
        label="Search comments..."
        density="compact"
        variant="outlined"
        hide-details
        clearable
        @click:clear="filters.query = ''"
      >
        <template #append-inner>
          <v-badge
            :model-value="commentsStore.filterCount > 0"
            :content="commentsStore.filterCount"
            color="primary"
            offset-x="2"
            offset-y="2"
          >
            <v-btn
              :icon="icons.filter"
              :color="commentsStore.filterCount > 0 || showFilters ? 'primary' : undefined"
              :active="showFilters"
              size="x-small"
              variant="text"
              :aria-label="showFilters ? 'Hide filters' : 'Show filters'"
              :aria-expanded="String(showFilters)"
              @click.stop="showFilters = !showFilters"
            />
          </v-badge>
        </template>
      </v-text-field>

      <div v-if="showFilters" class="comments-filters mt-2 pa-2 rounded">
        <div class="text-caption text-subtle mb-1">Show only</div>
        <v-chip-group v-model="showOnly" multiple column class="py-0">
          <v-chip
            v-for="option in showOnlyOptions"
            :key="option.value"
            :value="option.value"
            size="small"
            variant="outlined"
            color="primary"
            filter
          >
            {{ option.title }}
            <v-tooltip activator="parent" location="top" open-delay="300">
              {{ option.hint }}
            </v-tooltip>
          </v-chip>
        </v-chip-group>
        <v-autocomplete
          v-model="commentsStore.path"
          :items="pathItems"
          label="File or folder"
          density="compact"
          variant="outlined"
          hide-details
          clearable
          class="mt-3"
        />
        <div class="d-flex justify-end mt-1">
          <v-btn
            size="small"
            variant="text"
            color="primary"
            :disabled="commentsStore.filterCount === 0"
            @click="commentsStore.clearFilters()"
          >
            Clear filters
          </v-btn>
        </div>
      </div>
    </div>

    <v-btn-toggle
      v-model="filters.status"
      mandatory
      divided
      density="compact"
      variant="outlined"
      color="primary"
      aria-label="Status"
      class="comments-status mx-2 mt-2 flex-shrink-0"
    >
      <v-btn
        v-for="option in statusOptions"
        :key="option.value"
        :value="option.value"
        size="small"
        class="flex-grow-1 text-none"
      >
        {{ option.title }}
        <span class="comments-status-count ml-1">{{ option.count }}</span>
      </v-btn>
    </v-btn-toggle>

    <div
      v-if="!showFilters && commentsStore.filterCount > 0"
      class="d-flex flex-wrap ga-1 px-2 pt-2"
    >
      <v-chip
        v-if="filters.mine"
        size="small"
        closable
        close-label="Remove the filter Mine"
        @click:close="filters.mine = false"
      >
        Mine
      </v-chip>
      <v-chip
        v-if="filters.outdated"
        size="small"
        closable
        close-label="Remove the filter Outdated"
        @click:close="filters.outdated = false"
      >
        Outdated
      </v-chip>
      <v-chip
        v-if="commentsStore.path"
        size="small"
        closable
        :close-label="`Remove the filter ${pathTitle(commentsStore.path)}`"
        :prepend-icon="isFolder(commentsStore.path) ? icons.folder : icons.file"
        class="comments-filter"
        @click:close="commentsStore.path = null"
      >
        <FilePath :path="commentsStore.path" />
      </v-chip>
    </div>

    <div
      v-if="commentsStore.isFiltered"
      class="d-flex align-center flex-wrap ga-1 text-caption text-subtle pl-3 pr-2 pt-2 flex-shrink-0"
    >
      <span>{{ resultText }}</span>
      <v-btn
        size="x-small"
        variant="text"
        color="primary"
        @click="commentsStore.clearFilters(true)"
      >
        Clear all
      </v-btn>
      <v-spacer />
      <v-btn
        v-if="canStartThread"
        size="small"
        variant="tonal"
        color="primary"
        :prepend-icon="icons.add"
        @click="startThread"
      >
        Add Comment
      </v-btn>
    </div>

    <div ref="list" class="flex-grow-1 overflow-y-auto pa-2">
      <div v-if="commentsStore.isLoading && !commentsStore.loaded" class="text-center pa-4">
        <v-progress-circular indeterminate color="primary" />
      </div>
      <div v-else-if="commentsStore.loadFailed && !commentsStore.loaded" class="text-center pa-4">
        <v-icon :icon="icons.error" size="48" color="error" />
        <p class="mt-2">The comments couldn't be loaded.</p>
        <v-btn
          size="small"
          variant="tonal"
          class="mt-2"
          :loading="commentsStore.isLoading"
          @click="commentsStore.reload()"
        >
          Try again
        </v-btn>
      </div>
      <div v-else-if="threads.length === 0" class="text-center text-subtle pa-4">
        <v-icon :icon="icons.comments" size="48" />
        <p class="mt-2">{{ emptyText }}</p>
        <v-btn
          v-if="noMatch"
          size="small"
          variant="tonal"
          color="primary"
          class="mt-3"
          @click="commentsStore.clearFilters(true)"
        >
          Clear search and filters
        </v-btn>
      </div>
      <CommentThread v-for="thread in threads" :key="thread.id" :thread="thread" />
    </div>

    <div class="d-flex align-center ga-1 text-caption text-subtle px-3 py-1 flex-shrink-0 border-t">
      <v-icon :icon="icons.visibility" size="x-small" />
      <span class="text-truncate">Visible to everyone with access</span>
      <span class="d-inline-flex" tabindex="0" aria-label="Who can see comments">
        <v-icon :icon="icons.info" size="small" />
        <v-tooltip activator="parent" location="top" max-width="320">
          {{ visibilityNote }}
        </v-tooltip>
      </span>
    </div>
  </div>
</template>

<script>
import CommentThread from './CommentThread.vue';
import FilePath from '@/components/FilePath.vue';
import { useCommentsStore } from '@/stores/comments';
import { useFilesStore } from '@/stores/files';
import { COMMENTS_VISIBILITY_NOTE, canCommentOn, openCommentDialog } from '@/utils/comments';
import { displayPath } from '@/utils/paths';
import {
  mdiCommentAlertOutline,
  mdiCommentMultipleOutline,
  mdiCommentPlusOutline,
  mdiEyeOutline,
  mdiFileDocumentOutline,
  mdiFilterVariant,
  mdiFolderOutline,
  mdiInformationOutline,
  mdiMagnify,
} from '@mdi/js';

const STATUSES = [
  { value: 'open', title: 'Open' },
  { value: 'resolved', title: 'Resolved' },
  { value: 'all', title: 'All' },
];

// The search matches are highlighted in these parts of the threads
const SEARCHED = '.comment-thread-file, .comment-meta, .comment-body';
const HIGHLIGHT = 'comments-search';

const hasStatus = (thread, status) => status === 'all' || thread.status === status;

export default {
  name: 'CommentsPane',

  components: {
    CommentThread,
    FilePath,
  },

  data() {
    return {
      icons: {
        add: mdiCommentPlusOutline,
        comments: mdiCommentMultipleOutline,
        error: mdiCommentAlertOutline,
        file: mdiFileDocumentOutline,
        filter: mdiFilterVariant,
        folder: mdiFolderOutline,
        info: mdiInformationOutline,
        search: mdiMagnify,
        visibility: mdiEyeOutline,
      },
      showFilters: false,
      showOnlyOptions: [
        { value: 'mine', title: 'Mine', hint: 'Threads you started or replied to' },
        { value: 'outdated', title: 'Outdated', hint: 'The commented file or text is missing' },
      ],
      visibilityNote: COMMENTS_VISIBILITY_NOTE,
    };
  },

  computed: {
    commentsStore() {
      return useCommentsStore();
    },
    filters() {
      return this.commentsStore.filters;
    },
    showOnly: {
      get() {
        return this.showOnlyOptions
          .map((option) => option.value)
          .filter((value) => this.filters[value]);
      },
      set(values) {
        for (const option of this.showOnlyOptions) {
          this.filters[option.value] = values.includes(option.value);
        }
      },
    },
    statusOptions() {
      return STATUSES.map((status) => ({
        ...status,
        count: this.commentsStore.shownThreads.filter((thread) => hasStatus(thread, status.value))
          .length,
      }));
    },
    threads() {
      return this.commentsStore.shownThreads.filter((thread) =>
        hasStatus(thread, this.filters.status),
      );
    },
    // The files with threads and their folders, and the current filter
    pathItems() {
      const paths = new Set(this.commentsStore.path ? [this.commentsStore.path] : []);
      for (const thread of this.commentsStore.threads) {
        const segments = thread.path.split('/');
        for (let i = 2; i <= segments.length; i++) {
          paths.add(segments.slice(0, i).join('/'));
        }
      }
      return [...paths].sort().map((path) => ({ value: path, title: this.pathTitle(path) }));
    },
    resultText() {
      const total = this.commentsStore.threads.filter((thread) =>
        hasStatus(thread, this.filters.status),
      ).length;
      const what = this.filters.status === 'all' ? 'threads' : `${this.filters.status} threads`;
      return `${this.threads.length} of ${total} ${what}`;
    },
    // A new thread can be started right here when the comments are limited to an existing file
    canStartThread() {
      return canCommentOn(this.commentsStore.path);
    },
    // Only the comments of a file or folder, as its comment count shows them
    onlyPath() {
      return Boolean(this.commentsStore.path) && this.commentsStore.filterCount === 1;
    },
    noMatch() {
      return this.commentsStore.isFiltered && !(this.onlyPath && !this.filters.query?.trim());
    },
    emptyText() {
      if (this.noMatch) {
        return 'No comments match. Try other words, or clear the filters.';
      }
      const where = this.commentsStore.path ? ' here' : '';
      if (this.commentsStore.shownThreads.length === 0) {
        return `No comments${where} yet.`;
      }
      return `No ${this.filters.status} comments${where}.`;
    },
  },

  watch: {
    'filters.query'() {
      this.scheduleHighlight();
    },
  },

  mounted() {
    // Threads also change their content without the pane rendering again, e.g. when edited
    this.observer = new MutationObserver(() => this.scheduleHighlight());
    this.observer.observe(this.$refs.list, { childList: true, subtree: true, characterData: true });
  },

  beforeUnmount() {
    this.observer.disconnect();
    cancelAnimationFrame(this.highlightFrame);
    globalThis.CSS?.highlights?.delete(HIGHLIGHT);
  },

  methods: {
    startThread() {
      openCommentDialog(this.$root, this.commentsStore.path);
    },
    isFolder(path) {
      return Boolean(useFilesStore().all[path]?.is_directory) || this.isThreadFolder(path);
    },
    isThreadFolder(path) {
      return this.commentsStore.threads.some((thread) => thread.path.startsWith(`${path}/`));
    },
    pathTitle(path) {
      return displayPath(path) + (this.isFolder(path) ? '/' : '');
    },
    scheduleHighlight() {
      cancelAnimationFrame(this.highlightFrame);
      this.highlightFrame = requestAnimationFrame(() => this.highlight());
    },
    // Marks the matches without changing the threads, where the browser supports it
    highlight() {
      const highlights = globalThis.CSS?.highlights;
      if (!highlights) {
        return;
      }
      const query = this.filters.query?.trim().toLowerCase();
      if (!query) {
        highlights.delete(HIGHLIGHT);
        return;
      }
      const ranges = [];
      for (const element of this.$refs.list.querySelectorAll(SEARCHED)) {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node.data.toLowerCase();
          // Lower case can change the length of some characters, and then the offsets
          if (text.length !== node.data.length) {
            continue;
          }
          for (let i = text.indexOf(query); i !== -1; i = text.indexOf(query, i + query.length)) {
            const range = new Range();
            range.setStart(node, i);
            range.setEnd(node, i + query.length);
            ranges.push(range);
          }
        }
      }
      highlights.set(HIGHLIGHT, new Highlight(...ranges));
    },
  },
};
</script>

<style scoped>
.comments-filters {
  background: rgba(var(--v-theme-primary), 0.06);
}

.comments-status {
  height: 32px;
}

.comments-status-count {
  opacity: var(--v-medium-emphasis-opacity);
}

/* Long paths wrap instead of being cut */
.comments-filter {
  height: auto;
  min-height: 24px;
  max-width: 100%;
  white-space: normal;
}
</style>

<style>
::highlight(comments-search) {
  background-color: rgb(255, 213, 79);
  color: inherit;
}
</style>

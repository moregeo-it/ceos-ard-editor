<template>
  <div class="d-flex flex-column fill-height">
    <div class="px-2 pt-2 flex-shrink-0">
      <v-text-field
        v-model="filters.query"
        :prepend-inner-icon="icons.search"
        label="Search comments…"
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
        <div v-for="group in chipGroups" :key="group.id" class="mb-2">
          <div :id="`comments-filter-${group.id}`" class="text-caption text-subtle">
            {{ group.title }}
          </div>
          <v-chip-group
            :model-value="group.value"
            :multiple="group.multiple"
            column
            role="group"
            :aria-labelledby="`comments-filter-${group.id}`"
            class="py-0"
            @update:model-value="group.update"
          >
            <v-chip
              v-for="option in group.options"
              :key="option.value"
              :value="option.value"
              size="small"
              variant="outlined"
              color="primary"
              filter
            >
              {{ option.title }}
              <span class="comments-filter-count ml-1">{{ option.count }}</span>
              <v-tooltip activator="parent" location="top" open-delay="300">
                {{ option.hint }}
              </v-tooltip>
            </v-chip>
          </v-chip-group>
        </div>
        <div id="comments-paths-label" class="text-caption text-subtle">Files / Folders</div>
        <v-menu
          v-model="pathsMenu"
          :close-on-content-click="false"
          location="bottom start"
          max-height="360"
        >
          <template #activator="{ props: menuProps }">
            <v-input density="compact" hide-details>
              <v-field
                v-bind="menuProps"
                variant="outlined"
                :append-inner-icon="icons.menu"
                role="combobox"
                tabindex="0"
                aria-labelledby="comments-paths-label"
                class="comments-paths"
                @keydown.enter.space.self.prevent="pathsMenu = !pathsMenu"
              >
                <template #default="{ props: fieldProps }">
                  <div v-bind="fieldProps" class="d-flex flex-wrap align-center ga-1">
                    <v-chip
                      v-for="path in commentsStore.paths"
                      :key="path"
                      size="small"
                      closable
                      :close-label="`Remove the filter ${pathTitle(path)}`"
                      :prepend-icon="isFolder(path) ? icons.folder : icons.file"
                      class="comments-path-chip"
                      @click:close="removePath(path)"
                    >
                      <FilePath :path="path" />
                    </v-chip>
                  </div>
                </template>
              </v-field>
            </v-input>
          </template>
          <v-card class="comments-paths-menu">
            <v-text-field
              v-model="pathSearch"
              :prepend-inner-icon="icons.search"
              placeholder="Filter files and folders…"
              aria-label="Filter files and folders"
              density="compact"
              variant="plain"
              hide-details
              class="px-2"
            />
            <v-divider />
            <v-treeview
              :selected="commentsStore.paths"
              :items="pathTree"
              :search="pathSearch"
              item-value="value"
              item-title="title"
              selectable
              select-strategy="independent"
              open-all
              density="compact"
              @update:selected="selectPaths"
            >
              <template #prepend="{ item, isOpen }">
                <v-icon :icon="pathIcon(item, isOpen)" size="small" />
              </template>
              <template #append="{ item }">
                <span class="comments-filter-count ml-3">{{ item.count }}</span>
              </template>
            </v-treeview>
          </v-card>
        </v-menu>
      </div>

      <div v-else-if="activeFilters.length > 0" class="d-flex flex-wrap ga-1 pt-2">
        <v-chip
          v-for="filter in activeFilters"
          :key="filter.key"
          size="small"
          closable
          :close-label="`Remove the filter ${filter.label}`"
          :prepend-icon="filter.icon"
          :class="{ 'comments-filter': filter.path }"
          @click:close="filter.remove()"
        >
          <FilePath v-if="filter.path" :path="filter.path" />
          <template v-else>{{ filter.label }}</template>
        </v-chip>
      </div>
    </div>

    <div
      v-if="commentsStore.isFiltered"
      class="d-flex align-center flex-wrap ga-1 text-caption text-subtle pl-3 pr-2 pt-2 flex-shrink-0"
    >
      <span>{{ resultText }}</span>
      <v-btn
        v-if="commentsStore.filterCount > 0"
        size="small"
        variant="text"
        color="primary"
        class="text-none"
        @click="commentsStore.clearFilters()"
      >
        Clear filters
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
import { isMine, isWithin, useCommentsStore } from '@/stores/comments';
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
  mdiFolderOpenOutline,
  mdiFolderOutline,
  mdiInformationOutline,
  mdiMagnify,
  mdiMenuDown,
} from '@mdi/js';

const PARTICIPATION = [
  { value: 'participated', title: 'Participated', hint: 'Threads you started or replied to' },
  { value: 'not-participated', title: 'Not yet', hint: "Threads you haven't replied to yet" },
];

// The search matches are highlighted in these parts of the threads
const SEARCHED = '.comment-thread-file, .comment-meta, .comment-body';
const HIGHLIGHT = 'comments-search';

/** The text node and offset of a position in the joined text of `nodes`. */
function locate(nodes, offset, isEnd) {
  let found = nodes[0];
  for (const entry of nodes) {
    if (isEnd ? entry.start >= offset : entry.start > offset) {
      break;
    }
    found = entry;
  }
  return [found.node, offset - found.start];
}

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
        folderOpen: mdiFolderOpenOutline,
        info: mdiInformationOutline,
        menu: mdiMenuDown,
        search: mdiMagnify,
        visibility: mdiEyeOutline,
      },
      showFilters: false,
      pathsMenu: false,
      pathSearch: '',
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
    // Each count is the number of threads shown when picking the option, with the other filters
    chipGroups() {
      const count = (group, test) => this.commentsStore.matching(group).filter(test).length;
      return [
        {
          id: 'status',
          title: 'Status',
          multiple: true,
          value: this.filters.resolved ? ['resolved'] : [],
          update: (values) => (this.filters.resolved = values.includes('resolved')),
          options: [
            {
              value: 'resolved',
              title: 'Include resolved',
              hint: 'Also show the threads that were resolved',
              // Adds to the shown threads, unlike the other options
              count: `+${count('status', (thread) => thread.status === 'resolved')}`,
            },
          ],
        },
        {
          id: 'participation',
          title: 'You',
          value: this.filters.participation,
          update: (value) => (this.filters.participation = value ?? null),
          options: PARTICIPATION.map((option) => ({
            ...option,
            count: count(
              'participation',
              (thread) => isMine(thread) === (option.value === 'participated'),
            ),
          })),
        },
        {
          id: 'thread',
          title: 'Thread',
          multiple: true,
          value: this.filters.outdated ? ['outdated'] : [],
          update: (values) => (this.filters.outdated = values.includes('outdated')),
          options: [
            {
              value: 'outdated',
              title: 'Outdated',
              hint: 'The commented file or text is missing',
              count: count('outdated', (thread) => thread.outdated),
            },
          ],
        },
      ];
    },
    // The filters set, shown as chips while the filters are hidden
    activeFilters() {
      const filters = [];
      const { resolved, participation, outdated } = this.filters;
      if (resolved) {
        filters.push({
          key: 'resolved',
          label: 'Include resolved',
          remove: () => (this.filters.resolved = false),
        });
      }
      if (participation) {
        const title = PARTICIPATION.find((option) => option.value === participation).title;
        filters.push({
          key: 'participation',
          label: `You: ${title}`,
          remove: () => (this.filters.participation = null),
        });
      }
      if (outdated) {
        filters.push({
          key: 'outdated',
          label: 'Outdated',
          remove: () => (this.filters.outdated = false),
        });
      }
      for (const path of this.commentsStore.paths) {
        filters.push({
          key: path,
          label: this.pathTitle(path),
          path,
          icon: this.isFolder(path) ? this.icons.folder : this.icons.file,
          remove: () => this.removePath(path),
        });
      }
      return filters;
    },
    threads() {
      return this.commentsStore.shownThreads;
    },
    // The files with threads and the selected ones, in their folders, folders first
    pathTree() {
      const root = { children: new Map() };
      const paths = new Set(this.commentsStore.paths);
      for (const thread of this.commentsStore.threads) {
        paths.add(thread.path);
      }
      for (const path of paths) {
        let node = root;
        const segments = path.split('/').filter(Boolean);
        segments.forEach((segment, i) => {
          if (!node.children.has(segment)) {
            const value = `/${segments.slice(0, i + 1).join('/')}`;
            node.children.set(segment, { value, title: segment, children: new Map() });
          }
          node = node.children.get(segment);
        });
      }
      const threads = this.commentsStore.matching('paths');
      const toItems = (node) =>
        [...node.children.values()]
          .map((child) => ({
            value: child.value,
            title: child.title,
            count: threads.filter((thread) => isWithin(thread.path, child.value)).length,
            ...(child.children.size > 0 ? { children: toItems(child) } : {}),
          }))
          .sort(
            (a, b) =>
              Number(Boolean(b.children)) - Number(Boolean(a.children)) ||
              a.title.localeCompare(b.title),
          );
      return toItems(root);
    },
    resultText() {
      return `${this.threads.length} of ${this.commentsStore.threads.length} threads`;
    },
    // A new thread can be started right here when the comments are limited to an existing file
    canStartThread() {
      const { paths } = this.commentsStore;
      return paths.length === 1 && canCommentOn(paths[0]);
    },
    // Only the comments of files or folders, as a comment count shows them
    onlyPaths() {
      return this.commentsStore.paths.length > 0 && this.commentsStore.filterCount === 1;
    },
    noMatch() {
      return this.commentsStore.isFiltered && !(this.onlyPaths && !this.filters.query?.trim());
    },
    emptyText() {
      if (this.noMatch) {
        return 'No comments match. Try other words, or change the filters.';
      }
      const where = this.commentsStore.paths.length > 0 ? ' here' : '';
      if (this.commentsStore.matching('status').length === 0) {
        return `No comments${where} yet.`;
      }
      return `No open comments${where}.`;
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
      openCommentDialog(this.$root, this.commentsStore.paths[0]);
    },
    // A checked file or folder replaces the checked ones it contains or lies in
    selectPaths(paths) {
      const added = paths.filter((path) => !this.commentsStore.paths.includes(path));
      this.commentsStore.paths = paths.filter(
        (path) =>
          added.includes(path) ||
          !added.some((other) => isWithin(path, other) || isWithin(other, path)),
      );
    },
    removePath(path) {
      this.commentsStore.paths = this.commentsStore.paths.filter((other) => other !== path);
    },
    pathIcon(item, isOpen) {
      if (!item.children && !this.isFolder(item.value)) {
        return this.icons.file;
      }
      return isOpen ? this.icons.folderOpen : this.icons.folder;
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
        // Matches can span several text nodes, e.g. the segments of a path or formatted text
        const nodes = [];
        let text = '';
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          nodes.push({ node, start: text.length });
          text += node.data;
        }
        const lower = text.toLowerCase();
        // Lower case can change the length of some characters, and then the offsets
        if (lower.length !== text.length) {
          continue;
        }
        for (let i = lower.indexOf(query); i !== -1; i = lower.indexOf(query, i + query.length)) {
          const range = new Range();
          range.setStart(...locate(nodes, i, false));
          range.setEnd(...locate(nodes, i + query.length, true));
          ranges.push(range);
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

.comments-filter-count {
  opacity: var(--v-medium-emphasis-opacity);
}

/* Long paths wrap instead of being cut */
.comments-filter,
.comments-path-chip {
  height: auto;
  min-height: 24px;
  max-width: 100%;
  white-space: normal;
}
</style>

<style>
::highlight(comments-search) {
  background-color: var(--ceos-highlight);
  color: inherit;
}
</style>

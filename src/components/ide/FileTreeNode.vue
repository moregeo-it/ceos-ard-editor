<template>
  <div
    class="file-tree-node"
    :class="{
      'file-tree-node--child': depth > 0,
      'file-tree-node--last': isLast,
      'file-tree-node--folder': item.type === 'folder',
    }"
    :style="depth > 0 ? { '--connector-left': (depth - 1) * 1.5 + 1.25 + 'rem' } : undefined"
  >
    <div
      class="file-tree-row d-flex align-center"
      :class="{
        'file-tree-row--active': isActivated,
        'file-tree-row--folder': item.type === 'folder',
      }"
      :style="{ paddingLeft: depth * 1.5 + 0.25 + 'rem' }"
      role="button"
      tabindex="0"
      @click="handleClick"
      @keydown.enter.prevent="handleClick"
      @keydown.space.prevent="handleClick"
    >
      <!-- Toggle button (folders only) -->
      <div class="file-tree-toggle" v-if="item.type === 'folder'">
        <v-btn
          density="compact"
          :icon="isLoading ? undefined : toggleIcon"
          :loading="isLoading"
          :aria-label="`${isOpen ? 'Collapse' : 'Expand'} ${item.name}`"
          variant="text"
          size="small"
          tabindex="-1"
          @click.stop="handleToggle"
        >
          <template v-slot:loader>
            <v-progress-circular indeterminate="disable-shrink" size="16" width="2" />
          </template>
        </v-btn>
      </div>
      <div v-else class="file-tree-toggle-spacer" />

      <!-- Prepend icon -->
      <v-icon :icon="icon" size="small" :color="iconColor" class="mr-2" />

      <!-- Title area -->
      <div class="file-tree-title flex-grow-1 overflow-hidden">
        <div class="d-flex align-center">
          <span
            class="file-tree-label"
            :class="{ 'file-tree-label--result': isSearchResult }"
            @mouseenter="checkTruncated"
          >
            <v-tooltip
              activator="parent"
              location="top"
              open-delay="100"
              :disabled="!isTruncated && !isSearchResult"
            >
              <FilePath v-if="isSearchResult" :path="item.path" />
              <template v-else>{{ item.name }}</template>
            </v-tooltip>
            <span
              ref="nameEl"
              class="file-tree-name"
              :class="{ 'file-tree-name--result': isSearchResult && folder }"
              >{{ item.name }}</span
            >
            <span v-if="isSearchResult && folder" class="file-tree-folder text-caption text-subtle">
              <span class="file-tree-folder-dot">·</span>
              <span class="file-tree-folder-path"
                ><FilePath :path="folder" class="file-tree-folder-text"
              /></span>
            </span>
          </span>
          <span class="flex-grow-1" />
          <CommentCount v-if="item.type === 'file'" :path="item.path" class="ml-1 flex-shrink-0" />
          <FileStatusBadge v-if="item.status" :status="item.status" class="ml-2" />
        </div>
        <div v-if="item.excerpt" class="file-tree-excerpt text-caption text-pre-wrap text-subtle">
          {{ item.excerpt }}
        </div>
      </div>

      <!-- Append (context menu) -->
      <div class="file-tree-append ml-1">
        <slot name="append" :item="item" />
      </div>
    </div>

    <!-- Children (recursive) -->
    <div v-if="item.type === 'folder' && isOpen" class="file-tree-children">
      <FileTreeNode
        v-for="(child, index) in item.children"
        :key="child.path"
        :item="child"
        :depth="depth + 1"
        :is-last="index === item.children.length - 1"
        :opened-set="openedSet"
        :activated-path="activatedPath"
        :loading-paths="loadingPaths"
        @toggle="$emit('toggle', $event)"
        @activate="$emit('activate', $event)"
      >
        <template #append="slotProps">
          <slot name="append" v-bind="slotProps" />
        </template>
      </FileTreeNode>
    </div>
  </div>
</template>

<script>
import {
  mdiFileDocumentOutline,
  mdiFolderOutline,
  mdiFolderOpenOutline,
  mdiChevronDown,
  mdiChevronRight,
} from '@mdi/js';
import CommentCount from '../comments/CommentCount.vue';
import FilePath from '../FilePath.vue';
import FileStatusBadge from '../FileStatusBadge.vue';
import { folderOf } from '@/utils/paths';

export default {
  name: 'FileTreeNode',

  components: {
    CommentCount,
    FilePath,
    FileStatusBadge,
  },

  props: {
    item: { type: Object, required: true },
    depth: { type: Number, default: 0 },
    isLast: { type: Boolean, default: false },
    openedSet: { type: Set, required: true },
    activatedPath: { type: String, default: null },
    loadingPaths: { type: Array, default: () => [] },
  },

  emits: ['toggle', 'activate'],

  data() {
    return {
      isTruncated: false,
    };
  },

  computed: {
    isOpen() {
      return this.openedSet.has(this.item.path);
    },
    // Search results are listed flat, so they tell their folder
    isSearchResult() {
      return Boolean(this.item.resultType);
    },
    folder() {
      return folderOf(this.item.path);
    },
    isActivated() {
      return this.activatedPath === this.item.path;
    },
    isLoading() {
      return this.loadingPaths.includes(this.item.path);
    },
    toggleIcon() {
      return this.isOpen ? mdiChevronDown : mdiChevronRight;
    },
    icon() {
      if (this.item.type === 'folder') {
        return this.isOpen ? mdiFolderOpenOutline : mdiFolderOutline;
      }
      return mdiFileDocumentOutline;
    },
    iconColor() {
      if (this.item.status === 'added') return 'green';
      if (this.item.status === 'modified') return 'warning';
      if (this.item.status === 'renamed') return 'blue';
      if (this.item.status === 'deleted') return 'red';
      return undefined;
    },
  },

  methods: {
    handleClick() {
      if (this.item.type === 'folder') {
        this.$emit('toggle', this.item);
      } else {
        this.$emit('activate', this.item.path);
      }
    },
    handleToggle() {
      this.$emit('toggle', this.item);
    },
    checkTruncated() {
      const el = this.$refs.nameEl;
      this.isTruncated = !!el && el.scrollWidth > el.clientWidth;
    },
  },
};
</script>

<style scoped>
.file-tree-row {
  position: relative;
  cursor: pointer;
  padding: 0.2rem 0.5rem 0.2rem 0;
  min-height: 2rem;
  user-select: none;
}

/* The name (and folder) only, so the badge and buttons don't open the path tooltip */
.file-tree-label {
  display: flex;
  align-items: center;
  flex: 0 1 auto;
  min-width: 0;
}

.file-tree-label.file-tree-label--result {
  flex: 1 1 auto;
}

/* In search results the name gets the room first; the folder gives way, losing its start */
.file-tree-name.file-tree-name--result {
  flex: 0 1 auto;
}

.file-tree-folder {
  display: flex;
  align-items: baseline;
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

.file-tree-folder-dot {
  flex-shrink: 0;
  padding: 0 0.3em;
}

.file-tree-folder-path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  direction: rtl;
  text-align: left;
}

.file-tree-folder-text {
  direction: ltr;
  unicode-bidi: isolate;
}

.file-tree-row:hover {
  background-color: rgba(var(--v-theme-on-surface), 0.04);
}

.file-tree-row--active {
  background-color: rgba(var(--v-theme-primary), 0.12) !important;
}

.file-tree-node--child {
  position: relative;
}

/* Vertical line spanning full node height for non-last children */
.file-tree-node--child:not(.file-tree-node--last)::before {
  content: '';
  position: absolute;
  left: var(--connector-left);
  top: 0;
  bottom: 0;
  border-left: 1px solid rgba(var(--v-theme-on-surface), 0.3);
}

/* Horizontal branch at row center for non-last children */
.file-tree-node--child:not(.file-tree-node--last)::after {
  content: '';
  position: absolute;
  left: var(--connector-left);
  top: 1.25rem;
  width: 2.25rem;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.3);
}

.file-tree-node--child.file-tree-node--folder:not(.file-tree-node--last)::after {
  width: 0.5rem;
}

/* L-shaped connector with rounded corner for last child */
.file-tree-node--last::before {
  content: '';
  position: absolute;
  left: var(--connector-left);
  top: 0;
  height: 1.25rem;
  width: 2.25rem;
  border-left: 1px solid rgba(var(--v-theme-on-surface), 0.3);
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.3);
  border-bottom-left-radius: 0.375rem;
}

.file-tree-node--last.file-tree-node--folder::before {
  width: 0.5rem;
}

.file-tree-children {
  position: relative;
}

.file-tree-toggle {
  width: 2rem;
  min-width: 2rem;
  display: flex;
  align-items: center;
  justify-content: center;
}

.file-tree-toggle-spacer {
  width: 2rem;
  min-width: 2rem;
}

.file-tree-name {
  flex-grow: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 1rem;
}

.file-tree-title {
  min-width: 0;
}

.file-tree-append {
  flex-shrink: 0;
}
</style>

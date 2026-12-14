<template>
  <div class="json-schema-editor" :class="{ 'json-schema-editor--comment-gutter': commentGutter }">
    <v-alert
      v-if="readOnlyNote"
      class="read-only-note mb-4"
      density="compact"
      variant="tonal"
      type="info"
      :icon="false"
      :text="readOnlyNote"
    />
    <v-defaults-provider :defaults="defaults">
      <JsonForms
        v-if="formData"
        :data="formData"
        :schema="schema"
        :uischema="uiSchema"
        :renderers="renderers"
        @change="onChange"
        :readonly="this.readOnly"
      />
    </v-defaults-provider>
  </div>
</template>

<script>
import BaseEditorMixin from './BaseEditorMixin';
import { useNotificationsStore } from '@/stores/notifications';
import { JsonForms } from '@jsonforms/vue';
import { extendedVuetifyRenderers } from '@jsonforms/vue-vuetify';
import { markRaw } from 'vue';
import { getCodec, getEditingSchema, getUiSchema } from './utils';
import EnumChipsRenderer, { tester as enumChipsTester } from './renderers/EnumChipsRenderer.vue';
import StringArrayRenderer, {
  tester as stringArrayTester,
} from './renderers/StringArrayRenderer.vue';
import FileIdsRenderer, { tester as fileIdsTester } from './renderers/FileIdsRenderer.vue';
import TextControlRenderer, { tester as textTester } from './renderers/TextControlRenderer.vue';
import { useEditorStore } from '@/stores/editor';
import { useWorkspacesStore } from '@/stores/workspaces';
import { isMarked, useCommentsStore } from '@/stores/comments';
import { canCommentOn, findQuote } from '@/utils/comments';

// The components themselves must be imported: the production build drops the template of an unused default export
const renderers = markRaw([
  ...extendedVuetifyRenderers,
  { renderer: EnumChipsRenderer, tester: enumChipsTester },
  { renderer: StringArrayRenderer, tester: stringArrayTester },
  { renderer: FileIdsRenderer, tester: fileIdsTester },
  { renderer: TextControlRenderer, tester: textTester },
]);

const fieldDefaults = { density: 'compact', hideDetails: 'auto' };

export default {
  name: 'JsonSchemaEditor',
  mixins: [BaseEditorMixin],
  components: {
    JsonForms,
  },
  // For the comments of TextControlRenderer
  provide() {
    return {
      commentFile: () => this.file.path,
      commentGutter: () => this.commentGutter,
    };
  },
  data() {
    return {
      renderers: Object.freeze(renderers),
      defaults: Object.freeze({
        VTextField: fieldDefaults,
        VTextarea: { ...fieldDefaults, autoGrow: true, rows: 2 },
        VSelect: fieldDefaults,
        VCombobox: fieldDefaults,
        VAutocomplete: fieldDefaults,
      }),
      formData: null,
      // The data last shown, as JSON: changes to it are edits
      shownData: null,
      // The text this form wrote last; re-parsing it would reset fields while typing
      ownText: null,
    };
  },
  computed: {
    notifications() {
      return useNotificationsStore();
    },
    editorStore() {
      return useEditorStore();
    },
    // The fields look like the owner's, so say that they can't be changed; not before the role is known
    readOnlyNote() {
      if (!this.readOnly || !useWorkspacesStore().viewerRole) {
        return null;
      }
      return canCommentOn(this.file.path)
        ? 'Read only. To comment, select text in a field or use the button beside it.'
        : 'Read only.';
    },
    codec() {
      return getCodec(this.file);
    },
    schema() {
      return getEditingSchema(this.file);
    },
    // Text fields have comment buttons beside them; the other fields keep the same space free
    commentGutter() {
      const path = this.file.path;
      return (
        canCommentOn(path) || useCommentsStore().threads.some((thread) => isMarked(thread, path))
      );
    },
    uiSchema() {
      return getUiSchema(this.file);
    },
  },
  watch: {
    'editorStore.revealRequest.id'() {
      this.reveal();
    },
    data: {
      immediate: true,
      handler(text) {
        if (text !== this.ownText) {
          // An empty file parses to null
          this.formData = this.parse(text) ?? {};
          this.shownData = JSON.stringify(this.formData);
        }
      },
    },
  },
  mounted() {
    this.$nextTick(() => this.reveal());
  },
  methods: {
    /**
     * Show the text of a thread in its field, with the cursor at its start: the field can't mark it,
     * and selecting it would offer to comment on it. If the form doesn't show it, e.g. as it is in a
     * collapsed list item or not in a field, the file opens in the source code editor instead.
     */
    reveal() {
      const request = this.editorStore.revealRequest;
      if (!request || request.done || request.path !== this.file.path) {
        return;
      }
      const { field } = request.anchor ?? {};
      const element =
        field != null
          ? this.$el.querySelector(`[data-comment-field="${CSS.escape(field)}"]`)
          : null;
      const input = element?.querySelector('input, textarea');
      const range = input && findQuote(input.value, request.anchor);
      if (range) {
        request.done = true;
        input.focus();
        input.setSelectionRange(range[0], range[0]);
        element.scrollIntoView({ block: 'center' });
      } else {
        this.editorStore.show(this.file.path, true);
      }
    },
    parse(text) {
      try {
        return this.codec.parse(text);
      } catch (error) {
        this.notifications.error(
          'The file is invalid, opening in the source code editor. Please fix the issues there.',
        );
        this.$emit('error', error);
        return {};
      }
    },
    onChange(event) {
      // JSON Forms also reports the data it starts with: writing it back would only reformat the
      // file, e.g. add a final line break, and mark it as changed. Read-only forms never write.
      const shown = JSON.stringify(event.data);
      if (this.readOnly || shown === this.shownData) {
        return;
      }
      this.shownData = shown;
      const text = this.codec.stringify(event.data, this.data);
      this.ownText = text;
      this.data = text;
    },
  },
};
</script>

<style>
@import '@jsonforms/vue-vuetify/lib/jsonforms-vue-vuetify.css';

.json-schema-editor .vertical-layout-item + .vertical-layout-item {
  margin-top: 12px;
}
/* The comment buttons beside text fields: 40px wide, after a 4px margin. Buttons beside other
   fields, e.g. to upload, get the same column. */
.json-schema-editor--comment-gutter .control:not(:has(.control, .text-control, .v-input__append)) {
  padding-inline-end: 44px;
}
.json-schema-editor--comment-gutter .control:not(:has(.control, .text-control)) .v-input__append {
  justify-content: center;
  min-width: 40px;
  margin-inline-start: 4px;
}
.json-schema-editor .horizontal-layout {
  gap: 12px;
}
.json-schema-editor .horizontal-layout-item {
  padding: 0;
}
.json-schema-editor .chips-control .v-chip-group {
  padding: 0;
}
.json-schema-editor .chips-control-label {
  margin-bottom: 2px;
}
/* Lists of objects, e.g. glossary definitions: a heading with an add button, then light cards */
.json-schema-editor .array-list-toolbar {
  background: transparent;
  padding: 0;
  min-height: 0;
}
.json-schema-editor .array-list-toolbar .v-toolbar__content {
  height: auto !important;
  padding: 0;
}
.json-schema-editor .array-list-title {
  font-size: 1rem;
  font-weight: 500;
}
.json-schema-editor .array-list.v-card {
  box-shadow: none;
  background: transparent;
}
.json-schema-editor .array-list > .v-card-title,
.json-schema-editor .array-list > .v-card-text {
  padding-left: 0;
  padding-right: 0;
}
.json-schema-editor .array-list .v-expansion-panel {
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  box-shadow: none;
}
.json-schema-editor .array-list .v-expansion-panel::after {
  display: none;
}
.json-schema-editor .array-list-item-header {
  min-height: 44px;
  padding: 4px 12px;
}
.json-schema-editor .array-list-item-content .v-expansion-panel-text__wrapper {
  padding: 8px 12px 12px;
}
</style>

<style scoped>
.json-schema-editor {
  height: 100%;
  overflow-y: auto;
  padding: 16px;
}
</style>

<style scoped>
.json-schema-editor {
  height: 100%;
  overflow-y: auto;
}
</style>

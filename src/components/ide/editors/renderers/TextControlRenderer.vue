<template>
  <control-wrapper
    v-bind="controlWrapper"
    :styles="styles"
    :is-focused="isFocused"
    :applied-options="appliedOptions"
  >
    <div
      ref="host"
      class="text-control"
      :class="{ 'text-control--read-only': !control.enabled }"
      :data-comment-field="pointer"
      @select="updateSelection"
      @mouseup="updateSelection"
      @keyup="updateSelection"
      @keydown="onKeydown"
      @focusout="onFocusOut"
    >
      <component
        :is="multi ? 'VTextarea' : 'VTextField'"
        :id="control.id + '-input'"
        :class="[styles.control.input, { 'v-input--disabled': !control.enabled }]"
        :readonly="!control.enabled"
        :autofocus="appliedOptions.focus"
        :placeholder="appliedOptions.placeholder"
        :label="computedLabel"
        :hint="control.description"
        :persistent-hint="persistentHint()"
        :required="control.required"
        :error-messages="control.errors"
        :model-value="control.data"
        :maxlength="appliedOptions.restrict ? control.schema.maxLength : undefined"
        :counter="control.schema.maxLength"
        :clearable="control.enabled && clearable"
        v-bind="vuetifyProps(multi ? 'v-textarea' : 'v-text-field')"
        @update:model-value="onChange"
        @focus="handleFocus"
        @blur="handleBlur"
      >
        <template v-if="showActions" #append>
          <div class="comment-field-actions">
            <v-btn
              v-if="markedThreads.length > 0"
              class="comment-field-marker"
              size="small"
              :variant="hasFocusedThread ? 'flat' : 'tonal'"
              :color="commentColor"
              :aria-label="markerLabel"
              @click="showThreads"
            >
              <v-icon :icon="icons.comments" size="small" />
              <span class="ml-1">{{ markedThreads.length }}</span>
              <v-tooltip activator="parent" location="top">{{ markerLabel }}</v-tooltip>
            </v-btn>
            <span v-if="canComment" class="d-inline-flex">
              <v-btn
                class="comment-field-button"
                :icon="icons.addComment"
                size="small"
                variant="text"
                :aria-disabled="Boolean(fieldBlocker)"
                :class="{ 'comment-field-button--blocked': fieldBlocker }"
                aria-label="Comment on the field"
                @click="commentOnField"
              />
              <v-tooltip activator="parent" location="top">
                {{ fieldBlocker ?? 'Comment on the field' }}
              </v-tooltip>
            </span>
          </div>
        </template>
      </component>
      <button
        v-if="canCommentHere && buttonPosition"
        ref="selectionButton"
        type="button"
        class="comment-selection-button comment-field-selection-button"
        :style="{ left: `${buttonPosition.left}px`, top: `${buttonPosition.top}px` }"
        :aria-disabled="blocker ? 'true' : undefined"
        :title="blocker ? undefined : 'Comment on the selected text (Ctrl+Alt+M)'"
        @mousedown.prevent
        @click="comment"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="icons.addComment" /></svg>
        {{ blocker ?? 'Comment' }}
      </button>
    </div>
  </control-wrapper>
</template>

<script>
import {
  and,
  isOneOfEnumControl,
  isStringControl,
  not,
  rankWith,
  schemaMatches,
} from '@jsonforms/core';
import { rendererProps, useJsonFormsControl } from '@jsonforms/vue';
import { ControlWrapper, determineClearValue, useVuetifyControl } from '@jsonforms/vue-vuetify';
import { mdiCommentMultipleOutline, mdiCommentPlusOutline } from '@mdi/js';
import { VTextarea, VTextField } from 'vuetify/components';
import '../comment-button.css';
import { isMarked, useCommentsStore } from '@/stores/comments';
import { useEditorStore } from '@/stores/editor';
import {
  COMMENT_COLOR,
  canCommentOn,
  fieldBlocker,
  fieldPointer,
  findQuote,
  openCommentDialog,
  openThreadsLabel,
  selectionBlocker,
} from '@/utils/comments';
import { caretCoordinates } from '@/utils/caret';

// Up to what the server keeps, and a little more to tell repeated passages apart
const CONTEXT = 30;

/**
 * Text fields like those of the Vuetify renderers, plus comments: on the whole field with the
 * button beside it, and on selected text with a button at the selection, as in the source code
 * editor. Read-only
 * fields look disabled, but are `readonly`: disabled fields can't be focused, and Chromium
 * doesn't tell where their selected text is.
 */
const TextControlRenderer = {
  name: 'TextControlRenderer',
  components: {
    ControlWrapper,
    VTextarea,
    VTextField,
  },
  // The file the form shows, from JsonSchemaEditor
  inject: {
    commentFile: { default: () => () => null },
    // Whether the form keeps space for the comment buttons, also on fields without any
    commentGutter: { default: () => () => false },
  },
  props: {
    ...rendererProps(),
  },
  setup(props) {
    const clearValue = determineClearValue('');
    return useVuetifyControl(useJsonFormsControl(props), (value) => value || clearValue, 300);
  },
  data() {
    return {
      icons: {
        addComment: mdiCommentPlusOutline,
        comments: mdiCommentMultipleOutline,
      },
      // The selected text, as POST .../threads takes it
      selection: null,
      // Where the button at the selection goes, in the field's container
      buttonPosition: null,
      commentColor: COMMENT_COLOR,
    };
  },
  computed: {
    multi() {
      return Boolean(this.appliedOptions.multi);
    },
    // Not `path`, which is the renderer's prop for the data path
    filePath() {
      return this.commentFile();
    },
    pointer() {
      return fieldPointer(this.control.path);
    },
    markedThreads() {
      if (!this.filePath) {
        return [];
      }
      return useCommentsStore().threads.filter(
        (thread) => isMarked(thread, this.filePath) && thread.anchor.field === this.pointer,
      );
    },
    hasFocusedThread() {
      const focused = useCommentsStore().focusedThreadId;
      return this.markedThreads.some((thread) => thread.id === focused);
    },
    markerLabel() {
      return openThreadsLabel(this.markedThreads.length);
    },
    canComment() {
      return Boolean(this.filePath && canCommentOn(this.filePath));
    },
    showActions() {
      return this.commentGutter() || this.markedThreads.length > 0 || this.canComment;
    },
    canCommentHere() {
      return Boolean(this.selection && this.canComment);
    },
    fieldBlocker() {
      return fieldBlocker(this.filePath, this.control.data);
    },
    blocker() {
      return this.selection ? selectionBlocker(this.filePath, this.selection.text) : null;
    },
  },
  methods: {
    updateSelection(event) {
      const input = event.target;
      if (!this.filePath || !input?.matches?.('input, textarea')) {
        return;
      }
      const { selectionStart: start, selectionEnd: end, value } = input;
      const text = value.slice(start, end);
      this.selection = text.trim()
        ? {
            view: 'form',
            field: this.pointer,
            text,
            prefix: value.slice(Math.max(0, start - CONTEXT), start),
            suffix: value.slice(end, end + CONTEXT),
          }
        : null;
      this.buttonPosition = this.selection ? this.selectionPosition(input) : null;
      useEditorStore().setSelection(this.filePath, this.selection);
      this.$nextTick(() => this.keepButtonInside());
    },
    // Above the end of the selection where the user moved to, within the field
    selectionPosition(input) {
      const head =
        input.selectionDirection === 'backward' ? input.selectionStart : input.selectionEnd;
      const caret = caretCoordinates(input, head);
      const host = this.$refs.host.getBoundingClientRect();
      const field = input.getBoundingClientRect();
      return {
        left: field.left - host.left + Math.min(Math.max(caret.left, 0), input.clientWidth),
        top: field.top - host.top + Math.min(Math.max(caret.top, 0), input.clientHeight),
      };
    },
    keepButtonInside() {
      const button = this.$refs.selectionButton;
      if (!button || !this.buttonPosition) {
        return;
      }
      const max = Math.max(0, this.$refs.host.clientWidth - button.offsetWidth);
      if (this.buttonPosition.left > max) {
        this.buttonPosition = { ...this.buttonPosition, left: max };
      }
    },
    // The toolbar can still comment on the selection, the button here goes
    onFocusOut(event) {
      if (!this.$el.contains?.(event.relatedTarget)) {
        this.selection = null;
      }
    },
    onKeydown(event) {
      if (event.code === 'KeyM' && event.altKey && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        this.updateSelection(event);
        if (this.selection) {
          this.comment();
        } else {
          this.commentOnField();
        }
      }
    },
    comment() {
      if (this.selection && canCommentOn(this.filePath) && !this.blocker) {
        openCommentDialog(this.$root, this.filePath, this.selection);
      }
    },
    commentOnField() {
      if (this.canComment && !this.fieldBlocker) {
        openCommentDialog(this.$root, this.filePath, {
          view: 'form',
          field: this.pointer,
          text: this.control.data,
          prefix: '',
          suffix: '',
        });
      }
    },
    // Fields can't highlight text, so the first thread's quote is selected instead
    showThreads() {
      const thread = this.markedThreads[0];
      useCommentsStore().focusThread(thread);
      const input = this.$el.querySelector?.('input, textarea');
      const range = input && findQuote(input.value, thread.anchor);
      if (range) {
        input.focus();
        input.setSelectionRange(...range);
      }
    },
  },
};

export default TextControlRenderer;

// Free text only: not enums, formats such as dates, or fields with suggestions. Above the
// extended Vuetify renderers, which use 10
export const tester = rankWith(
  15,
  and(
    isStringControl,
    not(isOneOfEnumControl),
    schemaMatches(
      (schema) =>
        !schema.enum &&
        schema.const === undefined &&
        !schema.format &&
        !schema.oneOf &&
        !schema.anyOf,
    ),
    (uischema) =>
      uischema.options?.suggestion === undefined &&
      !uischema.options?.mask &&
      uischema.options?.format !== 'password',
  ),
);
</script>

<style scoped>
.text-control {
  position: relative;
}
/* As wide for every field, so that the fields line up */
.comment-field-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 56px;
}
.comment-field-selection-button {
  position: absolute;
  z-index: 5;
  transform: translateY(calc(-100% - 2px));
}
/* Faded like the disabled fields in App.vue, but the text stays selectable and the comment
   buttons in the append slot stay usable */
.text-control--read-only :deep(.v-input--disabled) {
  pointer-events: auto;
}
.text-control--read-only :deep(.v-field) {
  opacity: 0.6;
}
.text-control--read-only :deep(.v-input__append) {
  opacity: 1;
}
.comment-field-button--blocked {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>

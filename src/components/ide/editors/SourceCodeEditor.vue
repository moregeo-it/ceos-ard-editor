<template>
  <CodeMirror
    class="code-editor"
    v-model="data"
    v-bind="settings"
    @ready="onReady"
    @destroy="onDestroy"
  />
</template>

<script>
import BaseEditorMixin from './BaseEditorMixin';
import CodeMirror from 'vue-codemirror6';
import { ChangeSet, StateEffect } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { defaultKeymap, historyKeymap } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { syntaxHighlighting } from '@codemirror/language';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import { forceLinting, linter, lintGutter } from '@codemirror/lint';
import { markdown } from '@codemirror/lang-markdown';
import { yaml } from '@codemirror/lang-yaml';
import { bibtex } from '@citedrive/codemirror-lang-bibtex';
import { hyperLink } from '@uiw/codemirror-extensions-hyper-link';
import { markRaw } from 'vue';
import { commentMarks, refreshCommentButton, setCommentMarks } from './comment-marks';
import { isMarked, useCommentsStore } from '@/stores/comments';
import { useEditorStore } from '@/stores/editor';
import { useProblemsStore } from '@/stores/problems';
import { canCommentOn, openCommentDialog, selectionBlocker } from '@/utils/comments';
import { documentRange, toDiagnostic } from '@/utils/problems';

const MAX_DIAGNOSTICS = 100;
// forceLinting() does nothing unless a run is pending, e.g. after an edit
const problemsChanged = StateEffect.define();

export default {
  name: 'SourceCodeEditor',
  mixins: [BaseEditorMixin],
  components: {
    CodeMirror,
  },
  data() {
    return {
      view: null,
      // Not reactive, and the same extension across reconfigurations, so the marks stay
      comments: markRaw({
        extension: commentMarks({
          canComment: () => canCommentOn(this.file.path),
          blocker: (text) => selectionBlocker(this.file.path, text),
          onComment: (selection) => openCommentDialog(this.$root, this.file.path, selection),
          onMarkClick: (threadId) => this.focusThread(threadId),
          onSelection: (selection) => useEditorStore().setSelection(this.file.path, selection),
        }),
        // The edits since the file was saved, from the saved text to the shown one; null if unknown
        unsaved: null,
        // The saved text, with \n line breaks as CodeMirror has them
        saved: null,
      }),
    };
  },
  computed: {
    commentsStore() {
      return useCommentsStore();
    },
    editorStore() {
      return useEditorStore();
    },
    // Positions in the saved text
    marks() {
      const focused = this.commentsStore.focusedThreadId;
      return this.commentsStore.threads
        .filter((thread) => isMarked(thread, this.file.path))
        .map((thread) => ({
          id: thread.id,
          ...thread.anchor.position,
          focused: thread.id === focused,
        }));
    },
    commentButtonState() {
      return [canCommentOn(this.file.path), Boolean(this.editorStore.changed[this.file.path])];
    },
    savedText() {
      return this.editorStore.original[this.file.path];
    },
    problems() {
      return useProblemsStore().forFile(this.file.path);
    },
    fileExtension() {
      const path = this.file?.name ?? '';
      const filename = path.split('/').pop() ?? '';
      const parts = filename.split('.');
      if (parts.length < 2) {
        return '';
      }
      return parts.pop().toLowerCase();
    },
    languageExtension() {
      switch (this.fileExtension) {
        case 'md':
        case 'markdown':
          return markdown();
        case 'yml':
        case 'yaml':
          return yaml();
        case 'bib':
        case 'bibtex':
          return bibtex();
        default:
          return null;
      }
    },
    saveKeymap() {
      return {
        key: 'Mod-s',
        preventDefault: true,
        run: () => {
          if (!this.readOnly) {
            this.$emit('save');
          }
          return true;
        },
      };
    },
    settings() {
      const lintExtension = linter(
        (view) => [
          ...this.parseDiagnostics(this.languageExtension, view),
          ...this.problems.map((problem) => toDiagnostic(problem, view.state.doc)),
        ],
        {
          needsRefresh: (update) =>
            update.transactions.some((tr) => tr.effects.some((e) => e.is(problemsChanged))),
        },
      );

      const dark = this.$vuetify.theme.name === 'dark';
      const extensions = [
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, this.saveKeymap]),
        highlightSelectionMatches(),
        hyperLink,
        this.comments.extension,
        EditorView.updateListener.of(
          (update) => update.docChanged && this.trackEdits(update.changes),
        ),
        lintGutter(),
        lintExtension,
      ];
      if (dark) {
        // Apply the One Dark theme for syntax highlighting in dark mode.
        extensions.push(syntaxHighlighting(oneDarkHighlightStyle));
      }
      if (this.languageExtension) {
        extensions.push(this.languageExtension);
      }
      const settings = {
        basic: true,
        wrap: true,
        readonly: this.readOnly,
        dark,
        tabSize: 2,
        extensions,
      };
      return settings;
    },
  },
  watch: {
    marks() {
      this.applyMarks();
    },
    commentButtonState() {
      this.view?.dispatch({ effects: refreshCommentButton.of(null) });
    },
    savedText: {
      immediate: true,
      handler(saved) {
        this.comments.saved = typeof saved === 'string' ? saved.replace(/\r\n?/g, '\n') : null;
        this.trackEdits(null);
      },
    },
    'editorStore.revealRequest.id'() {
      this.revealThread();
    },
    problems() {
      if (this.view) {
        this.view.dispatch({ effects: problemsChanged.of(null) });
        forceLinting(this.view);
      }
    },
    'editorStore.reveal'() {
      this.revealPending();
    },
  },
  beforeUnmount() {
    this.editorStore.setSelection(this.file.path, null);
    this.view = null;
  },
  methods: {
    onReady({ view }) {
      this.view = markRaw(view);
      this.trackEdits(null);
      this.applyMarks();
      this.revealThread();
      this.revealPending();
    },
    onDestroy() {
      this.view = null;
    },
    isSaved() {
      const { saved } = this.comments;
      const doc = this.view.state.doc;
      return saved !== null && doc.length === saved.length && doc.toString() === saved;
    },
    /** Follow the unsaved edits, so the positions of the saved text can be mapped to the shown text. */
    trackEdits(changes) {
      if (!this.view) {
        return;
      }
      if (this.isSaved()) {
        this.comments.unsaved = ChangeSet.empty(this.view.state.doc.length);
        if (changes) {
          // The text became the saved one, e.g. as it was replaced by a save in another tab: the
          // marks moved with that change, so place them anew, once this update is done
          queueMicrotask(() => this.applyMarks());
        }
      } else if (changes && this.comments.unsaved) {
        this.comments.unsaved = this.comments.unsaved.compose(changes);
      } else if (!changes) {
        // Opened with unsaved changes made before: they can't be mapped
        this.comments.unsaved = null;
      }
    },
    /** A range of the saved text in the shown text, or null if it can't be told. */
    toShown(from, to) {
      const { unsaved } = this.comments;
      if (!unsaved || to > unsaved.length) {
        return null;
      }
      const mapped = { from: unsaved.mapPos(from, 1), to: unsaved.mapPos(to, -1) };
      return mapped.from < mapped.to ? mapped : null;
    },
    applyMarks() {
      if (!this.view) {
        return;
      }
      const marks = this.marks.flatMap((mark) => {
        const range = this.toShown(mark.from, mark.to);
        return range ? [{ ...mark, ...range }] : [];
      });
      this.view.dispatch({ effects: setCommentMarks.of(marks) });
    },
    focusThread(threadId) {
      const thread = this.commentsStore.threads.find((other) => other.id === threadId);
      if (thread) {
        this.commentsStore.focusThread(thread);
      }
    },
    // Once the tab is shown, as a hidden editor can't scroll
    async revealPending() {
      const request = this.editorStore.reveal;
      if (!this.view || request?.path !== this.file.path) {
        return;
      }
      this.editorStore.reveal = null;
      await this.$nextTick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const view = this.view;
      if (!view) {
        return;
      }
      const { from } = documentRange(view.state.doc, request.line, request.column);
      view.dispatch({
        selection: { anchor: from },
        effects: EditorView.scrollIntoView(from, { y: 'center' }),
      });
      view.focus();
    },
    /** Select the text of a thread that is to be shown in this file. */
    revealThread() {
      const request = this.editorStore.revealRequest;
      if (!this.view || !request || request.done || request.path !== this.file.path) {
        return;
      }
      request.done = true;
      const position = request.anchor?.position;
      const range = position && this.toShown(position.from, position.to);
      if (!range) {
        return;
      }
      this.view.dispatch({
        selection: { anchor: range.from, head: range.to },
        effects: EditorView.scrollIntoView(range.from, { y: 'center' }),
      });
      this.view.focus();
    },
    parseDiagnostics(languageSupport, view, { message = 'Syntax error' } = {}) {
      const parser = languageSupport?.language?.parser;
      if (!parser) {
        return [];
      }
      const tree = parser.parse(view.state.doc.toString());
      const cursor = tree.cursor();
      const diagnostics = [];
      do {
        if (cursor.type?.isError) {
          const from = cursor.from;
          const to = Math.max(from + 1, cursor.to);
          diagnostics.push({
            from,
            to,
            severity: 'error',
            message,
          });
          if (diagnostics.length >= MAX_DIAGNOSTICS) {
            break;
          }
        }
      } while (cursor.next());
      return diagnostics;
    },
  },
};
</script>

<style scoped>
:deep(.cm-editor) {
  height: 100%;
}
</style>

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
import { StateEffect } from '@codemirror/state';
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
import { useEditorStore } from '@/stores/editor';
import { useProblemsStore } from '@/stores/problems';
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
  computed: {
    editorStore() {
      return useEditorStore();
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
  created() {
    // Not reactive: the view is CodeMirror's own state
    this.view = null;
  },
  watch: {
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
  methods: {
    onReady({ view }) {
      this.view = view;
      this.revealPending();
    },
    onDestroy() {
      this.view = null;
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

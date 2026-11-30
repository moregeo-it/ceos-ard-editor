import { Prec, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap, showTooltip } from '@codemirror/view';
import { mdiCommentPlusOutline } from '@mdi/js';
import './comment-button.css';

/** Replace the marked threads: `[{id, from, to, focused}]`, in positions of the current text. */
export const setCommentMarks = StateEffect.define();
/** Show the comment button again, e.g. after saving or a role change. */
export const refreshCommentButton = StateEffect.define();

function buildMarks(marks, length) {
  const ranges = marks
    .filter((mark) => mark.from < mark.to && mark.to <= length)
    .map((mark) =>
      Decoration.mark({
        class: mark.focused ? 'cm-comment-mark cm-comment-mark-focused' : 'cm-comment-mark',
        attributes: { 'data-thread-id': mark.id },
      }).range(mark.from, mark.to),
    );
  return Decoration.set(ranges, true);
}

// Marks move along with typing, until the threads are loaded again
const marksField = StateField.define({
  create: () => Decoration.none,
  update(marks, transaction) {
    let updated = marks.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(setCommentMarks)) {
        updated = buildMarks(effect.value, transaction.state.doc.length);
      }
    }
    return updated;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** The main selection as POST .../threads takes it, or null if no text is selected. */
export function sourceSelection(state) {
  const range = state.selection.main;
  const text = state.sliceDoc(range.from, range.to);
  return text.trim() ? { view: 'source', from: range.from, to: range.to, text } : null;
}

function iconSvg(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}

function commentButton(options) {
  const tooltipOf = (state) => {
    const selection = sourceSelection(state);
    if (!selection || !options.canComment()) {
      return null;
    }
    const blocker = options.blocker(selection.text);
    return {
      pos: state.selection.main.head,
      above: true,
      create() {
        // CodeMirror styles the element it gets as a tooltip, so the button goes inside one
        const dom = document.createElement('div');
        dom.className = 'cm-comment-tooltip';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'comment-selection-button cm-comment-button';
        dom.append(button);
        if (blocker) {
          // Not `disabled`, so it still tells why; the reason shows right away, not as a title
          button.setAttribute('aria-disabled', 'true');
          button.append(iconSvg(mdiCommentPlusOutline), blocker);
        } else {
          button.append(iconSvg(mdiCommentPlusOutline), 'Comment');
          button.title = 'Comment on the selected text (Ctrl+Alt+M)';
        }
        // Keep the selection
        button.addEventListener('mousedown', (event) => event.preventDefault());
        button.addEventListener('click', () => {
          if (!blocker) {
            options.onComment(selection);
          }
        });
        return { dom };
      },
    };
  };

  return StateField.define({
    create: tooltipOf,
    update(tooltip, transaction) {
      const refresh = transaction.effects.some((effect) => effect.is(refreshCommentButton));
      return transaction.docChanged || transaction.selection || refresh
        ? tooltipOf(transaction.state)
        : tooltip;
    },
    provide: (field) => showTooltip.from(field),
  });
}

// The amber of COMMENT_COLOR in utils/comments.js
const theme = EditorView.baseTheme({
  '.cm-comment-mark': {
    backgroundColor: 'rgba(255, 213, 79, 0.35)',
    borderBottom: '2px solid #ffb300',
    cursor: 'pointer',
  },
  '.cm-comment-mark-focused': {
    backgroundColor: 'rgba(255, 179, 0, 0.6)',
  },
  '&dark .cm-comment-mark': {
    backgroundColor: 'rgba(255, 213, 79, 0.2)',
  },
  '&dark .cm-comment-mark-focused': {
    backgroundColor: 'rgba(255, 179, 0, 0.45)',
  },
  // Above CodeMirror's own tooltip colours of both themes
  '&light .cm-tooltip.cm-comment-tooltip, &dark .cm-tooltip.cm-comment-tooltip': {
    border: 'none',
    backgroundColor: 'transparent',
  },
});

/**
 * Comments on text: marks on the text of threads, a comment button at the selection, and Ctrl/Cmd+Alt+M.
 * The options are read whenever needed, so they can depend on reactive state.
 * @param {Object} options
 * @param {() => boolean} options.canComment Whether the user can comment on the file.
 * @param {(text: string) => string|null} options.blocker Why the selected text can't be commented on yet.
 * @param {(selection: Object) => void} options.onComment Comment on the selection.
 * @param {(threadId: string) => void} options.onMarkClick Show the thread of a clicked mark.
 * @param {(selection: Object|null) => void} options.onSelection The selected text changed.
 */
export function commentMarks(options) {
  const commentShortcut = (view) => {
    const selection = sourceSelection(view.state);
    if (selection && options.canComment() && !options.blocker(selection.text)) {
      options.onComment(selection);
    }
    return true;
  };

  return [
    marksField,
    commentButton(options),
    Prec.high(keymap.of([{ key: 'Mod-Alt-m', run: commentShortcut }])),
    EditorView.domEventHandlers({
      click(event, view) {
        const mark = event.target.closest?.('.cm-comment-mark');
        if (mark && view.state.selection.main.empty) {
          options.onMarkClick(mark.dataset.threadId);
        }
        return false;
      },
    }),
    EditorView.updateListener.of((update) => {
      if (update.selectionSet || update.docChanged) {
        options.onSelection(sourceSelection(update.state));
      }
    }),
    theme,
  ];
}

import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, showTooltip } from '@codemirror/view';
import { mdiCommentPlusOutline } from '@mdi/js';
import './comment-button.css';

/** Replace the marked threads: `[{id, from, to, focused}]`, in positions of the current text. */
export const setCommentMarks = StateEffect.define();
/** Show the comment button again, e.g. after saving or a role change. */
export const refreshCommentButton = StateEffect.define();
// Whether the user is still selecting, with the mouse button or Shift held down
const setSelecting = StateEffect.define();
// The lines fully in view, `{from, to}`, while text is selected
const setVisibleLines = StateEffect.define();

// How long a pause in selecting with the keyboard ends it, while Shift is still held
const KEYBOARD_PAUSE = 600;

const valueField = (effect, initial) =>
  StateField.define({
    create: () => initial,
    update(value, transaction) {
      for (const e of transaction.effects) {
        if (e.is(effect)) {
          value = e.value;
        }
      }
      return value;
    },
  });

const selectingField = valueField(setSelecting, false);
const visibleLinesField = valueField(setVisibleLines, null);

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

/**
 * Where the button goes: at the end of the selection where the user moved to, else at its other
 * end, else at the edge of the view that the selection goes on beyond, so that it stays in view.
 */
function buttonPlace(state) {
  const { head, anchor, from, to } = state.selection.main;
  const lines = state.field(visibleLinesField);
  const inView = (pos) => !lines || (pos >= lines.from && pos <= lines.to);
  if (inView(head)) {
    return { pos: head, above: true };
  }
  if (inView(anchor)) {
    return { pos: anchor, above: true };
  }
  if (from < lines.from && to > lines.to) {
    return head > lines.to
      ? { pos: state.doc.lineAt(lines.to).from, above: true }
      : { pos: lines.from, above: false };
  }
  return { pos: head, above: true };
}

function commentButton(options) {
  const tooltipOf = (state) => {
    const selection = sourceSelection(state);
    if (!selection || state.field(selectingField) || !options.canComment()) {
      return null;
    }
    const blocker = options.blocker(selection.text);
    return {
      ...buttonPlace(state),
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
          button.title = 'Add a comment to the selected text';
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
      const refresh = transaction.effects.some(
        (effect) => effect.is(refreshCommentButton) || effect.is(setSelecting),
      );
      if (transaction.docChanged || transaction.selection || refresh) {
        return tooltipOf(transaction.state);
      }
      // Scrolled: a new button only if it moves, so that it isn't made anew on every scroll
      if (tooltip && transaction.effects.some((effect) => effect.is(setVisibleLines))) {
        const place = buttonPlace(transaction.state);
        return place.pos === tooltip.pos && place.above === tooltip.above
          ? tooltip
          : { ...tooltip, ...place };
      }
      return tooltip;
    },
    provide: (field) => showTooltip.from(field),
  });
}

/** The lines fully in view, or null if no whole line is. */
function visibleLines(view) {
  const rect = view.scrollDOM.getBoundingClientRect();
  const top = rect.top - view.documentTop;
  const bottom = rect.bottom - view.documentTop;
  let first = view.lineBlockAtHeight(Math.max(0, top));
  if (first.top < top && first.to < view.state.doc.length) {
    first = view.lineBlockAt(first.to + 1);
  }
  let last = view.lineBlockAtHeight(bottom);
  if (last.bottom > bottom && last.from > 0) {
    last = view.lineBlockAt(last.from - 1);
  }
  return first.from <= last.from ? { from: first.from, to: last.to } : null;
}

/** Tells the comment button when the user finished selecting, and which lines are in view. */
const selectionTracker = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.view = view;
      this.timer = null;
      this.onScroll = () => this.measure();
      view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true });
    }
    update(update) {
      if (update.selectionSet || update.geometryChanged || update.viewportChanged) {
        this.measure();
      }
    }
    measure() {
      if (this.view.state.selection.main.empty) {
        return;
      }
      this.view.requestMeasure({
        key: this,
        read: (view) => visibleLines(view),
        write: (lines, view) => {
          const known = view.state.field(visibleLinesField);
          if (lines?.from !== known?.from || lines?.to !== known?.to) {
            // Not while measuring
            setTimeout(() => this.dispatch(setVisibleLines.of(lines)));
          }
        },
      });
    }
    dispatch(effect) {
      if (!this.destroyed) {
        this.view.dispatch({ effects: effect });
      }
    }
    startSelecting() {
      if (!this.view.state.field(selectingField)) {
        this.dispatch(setSelecting.of(true));
      }
    }
    stopSelecting() {
      clearTimeout(this.timer);
      if (this.view.state.field(selectingField)) {
        this.dispatch(setSelecting.of(false));
      }
    }
    destroy() {
      this.destroyed = true;
      clearTimeout(this.timer);
      this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
    }
  },
  {
    // Observers, as the keymap handles the keys that select
    eventObservers: {
      mousedown(event) {
        if (event.button === 0) {
          this.startSelecting();
          window.addEventListener('mouseup', () => this.stopSelecting(), {
            capture: true,
            once: true,
          });
        }
      },
      keydown(event) {
        if (event.shiftKey && event.key !== 'Shift') {
          this.startSelecting();
          clearTimeout(this.timer);
          this.timer = setTimeout(() => this.stopSelecting(), KEYBOARD_PAUSE);
        }
      },
      keyup(event) {
        if (event.key === 'Shift') {
          this.stopSelecting();
        }
      },
    },
  },
);

const theme = EditorView.baseTheme({
  '.cm-comment-mark': {
    backgroundColor: 'var(--ceos-highlight)',
    borderBottom: '2px solid #ffb300',
    cursor: 'pointer',
  },
  // The amber of COMMENT_COLOR in utils/comments.js
  '.cm-comment-mark-focused': {
    backgroundColor: 'rgba(255, 179, 0, 0.6)',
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
 * Comments on text: marks on the text of threads and a comment button at the selection.
 * The options are read whenever needed, so they can depend on reactive state.
 * @param {Object} options
 * @param {() => boolean} options.canComment Whether the user can comment on the file.
 * @param {(text: string) => string|null} options.blocker Why the selected text can't be commented on yet.
 * @param {(selection: Object) => void} options.onComment Comment on the selection.
 * @param {(threadIds: string[]) => void} options.onMarkClick Show the threads of a clicked place.
 * @param {(selection: Object|null) => void} options.onSelection The selected text changed.
 */
export function commentMarks(options) {
  return [
    marksField,
    selectingField,
    visibleLinesField,
    selectionTracker,
    commentButton(options),
    EditorView.domEventHandlers({
      click(event, view) {
        if (!view.state.selection.main.empty) {
          return false;
        }
        // Marks of threads on the same text are nested
        const threadIds = [];
        let mark = event.target.closest?.('.cm-comment-mark');
        while (mark && view.contentDOM.contains(mark)) {
          threadIds.push(mark.dataset.threadId);
          mark = mark.parentElement.closest('.cm-comment-mark');
        }
        if (threadIds.length > 0) {
          options.onMarkClick(threadIds);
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

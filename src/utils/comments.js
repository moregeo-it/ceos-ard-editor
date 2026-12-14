import { workspaceSession } from '@/services/events';
import { useCommentsStore } from '@/stores/comments';
import { useEditorStore } from '@/stores/editor';
import { useFilesStore } from '@/stores/files';
import { useNotificationsStore } from '@/stores/notifications';
import { useWorkspacesStore } from '@/stores/workspaces';
import { APP_TITLE } from '@/utils/branding';

/** Who can read comments, shown in the comments pane and the share dialog. */
export const COMMENTS_VISIBILITY_NOTE =
  'Comments are visible to everyone this workspace is shared with. Once the workspace owner ' +
  'submits the changes as a proposal (pull request), comments may also become visible to other ' +
  `users of the ${APP_TITLE}.`;

/** Whether the user can start a thread on `path`: an existing file, and the right to comment. */
export function canCommentOn(path) {
  const files = useFilesStore();
  // Search results can hold files that the tree hasn't loaded
  const file = files.all[path] ?? files.searchResults?.find((result) => result.path === path);
  return Boolean(
    useWorkspacesStore().canComment && file && !file.is_directory && file.status !== 'deleted',
  );
}

/**
 * Whether the user can start a thread on a file shown in the preview. The tree may not have loaded
 * it, so only files known to be deleted or folders are ruled out; the server checks the rest.
 */
export function canCommentFromPreview(path) {
  const file = useFilesStore().all[path];
  return Boolean(
    useWorkspacesStore().canComment && !file?.is_directory && file?.status !== 'deleted',
  );
}

// As the server allows
export const MAX_SELECTED_TEXT = 10000;

// The amber of the marks on commented text, also for the threads and fields they belong to
export const COMMENT_COLOR = '#ffb300';

/**
 * Why the selected text can't be commented on yet, or null if it can. Only for users who can
 * comment on the file; the server only accepts text of the file as saved.
 */
export function selectionBlocker(path, text) {
  if (useEditorStore().changed[path]) {
    return 'Save your changes to comment on selected text';
  }
  if (text.length > MAX_SELECTED_TEXT) {
    return `Select at most ${MAX_SELECTED_TEXT.toLocaleString('en')} characters to comment on`;
  }
  return null;
}

/** Why a whole form field can't be commented on yet, or null if it can. */
export function fieldBlocker(path, value) {
  // Also a value of another type, which the schema doesn't allow
  if (typeof value !== 'string' || !value.trim()) {
    return 'The field is empty';
  }
  if (useEditorStore().changed[path]) {
    return 'Save your changes to comment on the field';
  }
  if (value.length > MAX_SELECTED_TEXT) {
    return 'The field is too long to comment on as a whole. Select a part of it instead.';
  }
  return null;
}

/** The JSON Pointer of a form field from its JSON Forms path, e.g. `definitions.0.text`. */
export const fieldPointer = (path) =>
  path
    ? '/' +
      path
        .split('.')
        .map((part) => part.replaceAll('~', '~0').replaceAll('/', '~1'))
        .join('/')
    : '';

/** Where the quote is in a field's value, telling repeated passages apart by the text around them. */
export function findQuote(value, { quote, prefix, suffix }) {
  let best = null;
  let bestScore = -1;
  for (let index = value.indexOf(quote); index !== -1; index = value.indexOf(quote, index + 1)) {
    const end = index + quote.length;
    let before = 0;
    while (before < prefix.length && value[index - 1 - before] === prefix.at(-1 - before)) {
      before++;
    }
    let after = 0;
    while (after < suffix.length && value[end + after] === suffix[after]) {
      after++;
    }
    const score = before + after;
    if (score > bestScore) {
      best = [index, index + quote.length];
      bestScore = score;
    }
  }
  return best;
}

// A longer quote shows its beginning and its end
const QUOTE_LENGTH = 200;
const QUOTE_LINES = 4;

/** The quote, or its beginning and end with " […] " in between if it is long. */
export function shortenQuote(quote) {
  const lines = quote.split('\n');
  if (quote.length <= QUOTE_LENGTH && lines.length <= QUOTE_LINES) {
    return quote;
  }
  const half = QUOTE_LENGTH / 2;
  const lineCount = QUOTE_LINES / 2;
  let start = lines.slice(0, lineCount).join('\n').slice(0, half);
  let end = lines.slice(-lineCount).join('\n').slice(-half);
  // Whole words, unless a word is that long
  start = start.replace(/(?<=\s)\S+$/, '') || start;
  end = end.replace(/^\S+(?=\s)/, '') || end;
  return `${start.trimEnd()} […] ${end.trimStart()}`;
}

export const openThreadsLabel = (count) =>
  count === 1 ? '1 open comment thread' : `${count} open comment threads`;

/** Show the comments on a file, next to the file itself in the editor. */
export function showFileComments(path) {
  useCommentsStore().showComments(path);
  useEditorStore()
    .show(path)
    .catch((error) => console.error('Error opening file in editor:', error));
}

// The draft of a new thread on a file, kept in the drafts of replies
const newThreadDraft = (path) => `new:${path}`;

/**
 * Ask for the first comment of a new thread on a file, or on text selected in it, then show the
 * file's comments.
 * @param {Object} root The root component (`this.$root`), which opens dialogs.
 * @param {string} path The file, e.g. `/requirements/foo.yaml`.
 * @param {Object} [selection] The selected text, as POST .../threads takes it.
 * @param {string} [field] The label of the form field, when commenting on all of its text.
 */
export function openCommentDialog(root, path, selection = null, field = null) {
  const workspaceId = useWorkspacesStore().currentWorkspace?.id;
  const session = workspaceSession();
  const comments = useCommentsStore();
  const draft = newThreadDraft(path);
  let target = path.split('/').pop();
  if (field) {
    target = `the field "${field}"`;
  } else if (selection) {
    target = 'the selected text';
  }
  root.openDialog('CommentDialog', {
    path,
    title: `New comment on ${target}`,
    quote: selection?.text.trim() ?? null,
    body: comments.drafts[draft] ?? '',
    onAcceptance: async (body) => {
      if (session !== workspaceSession()) {
        throw new Error('The workspace was closed, so your comment was not sent.');
      }
      const thread = await comments.createThread(path, body, workspaceId, selection);
      if (session === workspaceSession()) {
        comments.setDraft(draft, '');
        if (thread?.anchor) {
          comments.focusThreads([thread]);
        } else {
          comments.showComments(path);
        }
      }
    },
    // The text was selected in a version of the file that isn't saved anymore
    onReload: (body) => {
      if (session !== workspaceSession()) {
        return;
      }
      comments.setDraft(draft, body);
      comments.reloadPath(path);
      useEditorStore()
        .sync(path)
        .then(() =>
          useNotificationsStore().info(
            'The file was reloaded. Select the text again to comment on it; your comment is kept.',
          ),
        )
        .catch((error) =>
          useNotificationsStore().error(`The file could not be reloaded: ${error.message}`),
        );
    },
  });
}

/** Comment on the text selected in the open file, from the toolbar. */
export function commentOnSelection(root) {
  const current = useEditorStore().selection;
  if (
    current &&
    canCommentOn(current.path) &&
    !selectionBlocker(current.path, current.selection.text)
  ) {
    openCommentDialog(root, current.path, current.selection);
  }
}

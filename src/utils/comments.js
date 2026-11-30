import { workspaceSession } from '@/services/events';
import { useCommentsStore } from '@/stores/comments';
import { useEditorStore } from '@/stores/editor';
import { useFilesStore } from '@/stores/files';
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
  if (!value?.trim()) {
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

/** Where the quote is in a field's value, telling repeated passages apart by the text before them. */
export function findQuote(value, { quote, prefix }) {
  let best = null;
  let bestScore = -1;
  for (let index = value.indexOf(quote); index !== -1; index = value.indexOf(quote, index + 1)) {
    const before = value.slice(0, index);
    let score = 0;
    while (score < prefix.length && before.at(-1 - score) === prefix.at(-1 - score)) {
      score++;
    }
    if (score > bestScore) {
      best = [index, index + quote.length];
      bestScore = score;
    }
  }
  return best;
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

/**
 * Ask for the first comment of a new thread on a file, or on text selected in it, then show the
 * file's comments.
 * @param {Object} root The root component (`this.$root`), which opens dialogs.
 * @param {string} path The file, e.g. `/requirements/foo.yaml`.
 * @param {Object} [selection] The selected text, as POST .../threads takes it.
 */
export function openCommentDialog(root, path, selection = null) {
  const workspaceId = useWorkspacesStore().currentWorkspace?.id;
  const session = workspaceSession();
  root.openDialog('CommentDialog', {
    path,
    quote: selection?.text.trim() ?? null,
    onAcceptance: async (body) => {
      if (session !== workspaceSession()) {
        throw new Error('The workspace was closed, so your comment was not sent.');
      }
      const comments = useCommentsStore();
      const thread = await comments.createThread(path, body, workspaceId, selection);
      if (session === workspaceSession()) {
        if (thread?.anchor) {
          comments.focusThread(thread);
        } else {
          comments.showComments(path);
        }
      }
    },
  });
}

/** Comment on the text selected in the open file, from the toolbar or a shortcut. */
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

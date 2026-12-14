import { anchor, test, expect, thread } from './support/mock-api';

const FILE = '/glossary/accuracy.yaml';
// As shown, without the leading slash
const SHOWN = 'glossary/accuracy.yaml';
const OTHER = { user_id: 'user-2', github_id: '5151', username: 'mmohr' };
const REPLIER = { user_id: 'user-3', github_id: '6262', username: 'areply' };

const row = (page, name) =>
  page
    .locator('.file-tree-row')
    .filter({ has: page.locator('.file-tree-name').getByText(name, { exact: true }) });

const threads = (page) => page.locator('.comment-thread');

// A chip in the filter panel, by its title and count, e.g. 'Resolved 1'
const filterChip = (page, text) =>
  page.locator('.comments-filters .v-chip').filter({ hasText: text });

async function openWorkspace(page) {
  await page.goto('/workspaces/ws-1');
  await expect(row(page, 'glossary')).toBeVisible();
}

async function menuEntries(page, name) {
  await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
  const items = page.locator('.v-overlay--active .v-list-item-title');
  await expect(items.first()).toBeVisible();
  const entries = (await items.allTextContents()).map((entry) => entry.trim());
  await page.keyboard.press('Escape');
  return entries;
}

async function commentOnFile(page, name, text) {
  await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
  await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Comment' }).click();
  await page.getByLabel('Comment', { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
}

test.describe('Comments', () => {
  test('the owner comments on a file from the file tree', async ({ page, api }) => {
    await openWorkspace(page);
    await row(page, 'glossary').click();

    await commentOnFile(page, 'accuracy.yaml', 'Is this **definition** right?');

    // The comments of the file are shown
    await expect(page.getByRole('tab', { name: /Comments/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(threads(page)).toHaveCount(1);
    await expect(threads(page).locator('strong')).toHaveText('definition');
    expect(api.threads[0].path).toBe(FILE);

    // The file tree counts the open thread
    await page.getByRole('tab', { name: 'Files' }).click();
    await expect(row(page, 'accuracy.yaml').locator('.comment-count')).toHaveText('1');
    await expect(row(page, 'glossary').locator('.comment-count')).toHaveCount(0);
  });

  for (const [platform, userAgent, keys] of [
    ['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Ctrl'],
    ['macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'Command'],
  ]) {
    test(`the comment dialog names the keys that send on ${platform}`, async ({ page }) => {
      await page.addInitScript(
        (userAgent) =>
          Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => userAgent }),
        userAgent,
      );
      await openWorkspace(page);
      await row(page, 'glossary').click();
      await page.getByRole('button', { name: 'Actions for accuracy.yaml', exact: true }).click();
      await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Comment' }).click();

      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(`Markdown is supported. Press ${keys}+Enter to send.`);
      await dialog.getByLabel('Comment', { exact: true }).fill('Sent with the keys');
      await dialog.getByLabel('Comment', { exact: true }).press('ControlOrMeta+Enter');
      await expect(threads(page)).toHaveCount(1);
    });
  }

  test('the file tree counts the threads of a deleted file', async ({ page, api }) => {
    api.status.set(FILE, 'deleted');
    api.threads = [thread({ path: FILE, body: 'On accuracy', outdated: true })];
    await openWorkspace(page);
    await row(page, 'glossary').click();

    await expect(row(page, 'accuracy.yaml').locator('.comment-count')).toHaveText('1');
  });

  test('reply, resolve and reopen a thread', async ({ page, api }) => {
    api.threads = [thread({ path: FILE, body: 'Is this right?', author: OTHER })];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();

    await threads(page).getByPlaceholder('Reply…').fill('Yes, it is from ISO 19157.');
    await threads(page).getByRole('button', { name: 'Reply' }).click();
    await expect(threads(page)).toContainText('Yes, it is from ISO 19157.');

    await threads(page).getByRole('button', { name: 'Resolve thread' }).click();
    await expect(threads(page)).toHaveCount(0);
    await expect(page.getByText('No open comments.')).toBeVisible();

    await page.getByRole('button', { name: 'Show filters' }).click();
    await filterChip(page, 'Include resolved +1').click();
    await expect(threads(page)).toContainText('Resolved by jdoe');
    await threads(page).getByRole('button', { name: 'Reopen thread' }).click();
    await expect(threads(page).getByText('Resolved', { exact: true })).toHaveCount(0);
  });

  test('authors edit and delete their own comments', async ({ page, api }) => {
    api.threads = [thread({ path: FILE, body: 'A typo' })];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();

    await threads(page).getByRole('button', { name: 'Actions for the comment of jdoe' }).click();
    await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Edit' }).click();
    await threads(page).locator('textarea').first().fill('No typo after all');
    await threads(page).getByRole('button', { name: 'Save' }).click();
    await expect(threads(page)).toContainText('No typo after all');
    await expect(threads(page)).toContainText('(edited)');

    // The only comment goes with its thread
    await threads(page).getByRole('button', { name: 'Actions for the comment of jdoe' }).click();
    await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Delete' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(threads(page)).toHaveCount(0);
    expect(api.threads).toEqual([]);
  });

  test('comments with replies after them become placeholders', async ({ page, api }) => {
    const base = thread({ path: FILE, body: 'First' });
    const reply = (n) => ({ ...base.comments[0], id: `c${n}`, body: `Reply ${n}` });
    api.threads = [{ ...base, comments: [base.comments[0], reply(2), reply(3)] }];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();

    const remove = async (text, outcome) => {
      await threads(page)
        .locator('.comment')
        .filter({ hasText: text })
        .getByRole('button', { name: 'Actions for the comment of jdoe' })
        .click();
      await page.locator('.v-overlay--active .v-list-item').filter({ hasText: 'Delete' }).click();
      await expect(page.getByText(outcome)).toBeVisible();
      await page.getByRole('button', { name: 'Delete', exact: true }).click();
    };

    await remove('Reply 2', 'The replies stay');
    await expect(threads(page).getByText('Comment deleted')).toBeVisible();
    await expect(threads(page)).toContainText('Reply 3');

    // The last one goes with the placeholder before it
    await remove('Reply 3', 'It is removed.');
    await expect(threads(page).locator('.comment')).toHaveCount(1);

    await remove('First', 'It is removed, and the thread with it.');
    await expect(threads(page)).toHaveCount(0);
  });

  test('drafts survive switching to the files', async ({ page, api }) => {
    api.threads = [thread({ path: FILE, body: 'Is this right?', author: OTHER })];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await threads(page).getByPlaceholder('Reply…').fill('Half a reply');

    await page.getByRole('tab', { name: 'Files' }).click();
    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(threads(page).getByPlaceholder('Reply…')).toHaveValue('Half a reply');
  });

  test('the share dialog offers the modes the server enables', async ({ page, api }) => {
    api.shareModes = ['readonly'];
    await openWorkspace(page);
    await page.getByRole('button', { name: 'Share' }).click();

    await page.locator('.v-dialog .v-select').filter({ hasText: 'Access' }).first().click();
    await expect(page.locator('.v-select__content .v-list-item')).toHaveText(['View only']);
  });

  test('the share dialog only grants enabled modes', async ({ page, api }) => {
    api.shareModes = ['comment'];
    await openWorkspace(page);
    await page.getByRole('button', { name: 'Share' }).click();

    const dialog = page.locator('.v-dialog');
    await expect(dialog.locator('.v-select').filter({ hasText: 'Access' }).first()).toContainText(
      'Can comment',
    );
    await dialog.getByLabel('GitHub username(s)').fill('mmohr');
    await dialog.getByRole('button', { name: 'Invite' }).click();
    await expect
      .poll(() =>
        api.requests.find((r) => r.method === 'POST' && r.path.endsWith('/collaborators')),
      )
      .toBeTruthy();
    const invite = api.requests.find(
      (r) => r.method === 'POST' && r.path.endsWith('/collaborators'),
    );
    expect(JSON.parse(invite.body).mode).toBe('comment');
  });

  test('commenters comment, but neither edit files nor delete comments of others', async ({
    page,
    api,
  }) => {
    api.workspaces[0].viewer_role = 'comment';
    api.threads = [thread({ path: FILE, body: 'From the owner', author: OTHER })];
    await openWorkspace(page);
    await row(page, 'glossary').click();

    // Commenting, and what viewers can do too; nothing that changes the file
    expect(await menuEntries(page, 'accuracy.yaml')).toEqual([
      'Open in Source Code Editor',
      'Comment',
      'Download',
    ]);

    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(threads(page).getByPlaceholder('Reply…')).toBeVisible();
    await expect(
      threads(page).getByRole('button', { name: /Actions for the comment/ }),
    ).toHaveCount(0);
  });

  test('viewers only read the comments', async ({ page, api }) => {
    api.workspaces[0].viewer_role = 'readonly';
    api.threads = [thread({ path: FILE, body: 'Visible to viewers', author: OTHER })];
    await openWorkspace(page);
    await row(page, 'glossary').click();

    expect(await menuEntries(page, 'accuracy.yaml')).toEqual([
      'Open in Source Code Editor',
      'Download',
    ]);
    await row(page, 'accuracy.yaml').locator('.comment-count').click();
    await expect(threads(page)).toContainText('Visible to viewers');
    await expect(threads(page).getByPlaceholder('Reply…')).toHaveCount(0);
    await expect(threads(page).getByRole('button', { name: 'Resolve thread' })).toHaveCount(0);
  });

  test('shows the comments of others live', async ({ page }) => {
    let socket;
    await page.routeWebSocket(/^ws:\/\/localhost:8099\//, (ws) => (socket = ws));
    await openWorkspace(page);
    await row(page, 'glossary').click();

    await expect.poll(() => socket).toBeTruthy();
    socket.send(
      JSON.stringify({
        type: 'thread.created',
        ts: new Date().toISOString(),
        actor_user_id: OTHER.user_id,
        path: FILE,
        thread: thread({ path: FILE, body: 'Live from mmohr', author: OTHER }),
      }),
    );
    await expect(row(page, 'accuracy.yaml').locator('.comment-count')).toHaveText('1');

    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(threads(page)).toContainText('Live from mmohr');
  });

  test('late and stale updates never undo newer ones', async ({ page, api }) => {
    let socket;
    await page.routeWebSocket(/^ws:\/\/localhost:8099\//, (ws) => (socket = ws));
    const current = thread({ path: FILE, body: 'Current', updated_at: '2026-10-05T10:00:00Z' });
    api.threads = [current];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(threads(page)).toContainText('Current');
    await expect.poll(() => socket).toBeTruthy();

    const send = (type, fields) =>
      socket.send(
        JSON.stringify({
          type,
          ts: new Date().toISOString(),
          actor_user_id: OTHER.user_id,
          path: FILE,
          ...fields,
        }),
      );
    const older = thread({ path: FILE, body: 'Older', updated_at: '2026-10-04T10:00:00Z' });
    send('thread.updated', { thread: older });
    // Events are applied in order: once the marker shows, the older update was handled
    send('thread.created', { thread: thread({ id: 'marker', path: FILE, body: 'Marker' }) });
    await expect(threads(page)).toContainText(['Marker', 'Current']);
    await expect(threads(page).getByText('Older')).toHaveCount(0);

    send('thread.deleted', { thread_id: 'marker' });
    send('thread.deleted', { thread_id: current.id });
    await expect(threads(page)).toHaveCount(0);

    // A late update of the deleted thread doesn't bring it back
    send('thread.updated', { thread: { ...current, updated_at: '2026-10-06T10:00:00Z' } });
    await page.getByRole('tab', { name: 'Files' }).click();
    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(threads(page)).toHaveCount(0);
  });

  test('a missing file stays missing until a newer version or a reload', async ({ page, api }) => {
    let socket;
    await page.routeWebSocket(/^ws:\/\/localhost:8099\//, (ws) => (socket = ws));
    const missing = thread({ path: FILE, body: 'On accuracy', outdated: true });
    api.threads = [missing];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(threads(page).getByText('File missing')).toBeVisible();
    await expect.poll(() => socket).toBeTruthy();

    const send = (type, fields) =>
      socket.send(JSON.stringify({ type, ts: new Date().toISOString(), path: FILE, ...fields }));
    // The same version from before the file went: not applied
    send('thread.updated', {
      actor_user_id: OTHER.user_id,
      thread: { ...missing, outdated: false, missing: null },
    });
    send('thread.created', {
      actor_user_id: OTHER.user_id,
      thread: thread({ id: 'marker', path: '/README.md', body: 'Marker' }),
    });
    await expect(threads(page)).toContainText(['Marker']);
    await expect(threads(page).getByText('File missing')).toBeVisible();

    // Saving the file restores it
    api.threads = [{ ...missing, outdated: false, missing: null }];
    send('file.saved', {
      actor_user_id: 'user-1',
      file: { name: 'accuracy.yaml', path: FILE, is_directory: false, status: 'modified' },
    });
    await expect(threads(page).getByText('File missing')).toHaveCount(0);
  });

  test('the file filter follows a rename', async ({ page, api }) => {
    let socket;
    await page.routeWebSocket(/^ws:\/\/localhost:8099\//, (ws) => (socket = ws));
    api.threads = [thread({ path: FILE, body: 'On accuracy' })];
    await openWorkspace(page);
    await row(page, 'glossary').click();
    await row(page, 'accuracy.yaml').locator('.comment-count').click();
    await expect(page.locator('.comments-filter')).toContainText(SHOWN);

    await expect.poll(() => socket).toBeTruthy();
    const file = {
      name: 'precision.yaml',
      path: '/glossary/precision.yaml',
      is_directory: false,
      status: 'renamed',
    };
    socket.send(
      JSON.stringify({
        type: 'file.renamed',
        ts: new Date().toISOString(),
        actor_user_id: 'user-1',
        path: FILE,
        old_path: FILE,
        file,
      }),
    );
    await expect(page.locator('.comments-filter')).toContainText('glossary/precision.yaml');
  });

  test('comments show HTML as text, and no unsafe links', async ({ page, api }) => {
    api.threads = [
      thread({
        path: FILE,
        body: '<img src="x" onerror="window.hacked = true"> <b>not bold</b> **bold** [link](javascript:window.hacked=true)',
      }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();

    await expect(threads(page)).toHaveCount(1);
    const body = threads(page).locator('.comment-body');
    await expect(body).toContainText(
      '<img src="x" onerror="window.hacked = true"> <b>not bold</b>',
    );
    await expect(body.locator('img, b')).toHaveCount(0);
    await expect(body.locator('strong')).toHaveText('bold');
    await expect(threads(page).locator('.comment-body a[href^="javascript"]')).toHaveCount(0);
    expect(await page.evaluate(() => window.hacked)).toBeUndefined();
  });

  test('the file filter names the file, and shows all again', async ({ page, api }) => {
    api.threads = [
      thread({ path: FILE, body: 'On accuracy' }),
      thread({ id: 'thread-2', path: '/README.md', body: 'On the readme' }),
    ];
    await openWorkspace(page);
    await row(page, 'glossary').click();
    await row(page, 'accuracy.yaml').locator('.comment-count').click();

    await expect(page.locator('.comments-filter')).toHaveText(SHOWN);
    await expect(threads(page)).toHaveCount(1);
    // Next to the file itself
    await expect(page.locator('.editor-tabs .v-tab--selected')).toContainText('accuracy.yaml');
    // As breadcrumbs, which still read and copy as the plain path
    await expect(page.locator('.comments-filter .file-path-separator')).toHaveCount(1);
    // Threads are titled with the whole path
    const title = threads(page).getByRole('link', { name: SHOWN, exact: true });
    await title.hover();
    await expect(
      page.locator('.v-tooltip .v-overlay__content').filter({ hasText: 'Open in the editor' }),
    ).toBeVisible();

    await page.getByRole('button', { name: `Remove the filter ${SHOWN}` }).click();
    await expect(page.locator('.comments-filter')).toHaveCount(0);
    await expect(threads(page)).toHaveCount(2);
  });

  test('the comment badge shows its own tooltip, not the path', async ({ page, api }) => {
    api.threads = [thread({ path: FILE, body: 'On accuracy' })];
    await openWorkspace(page);
    await page.getByRole('textbox', { name: 'Search files and folders…' }).fill('accuracy');
    const result = page.locator('.file-tree-row').filter({ hasText: 'accuracy.yaml' });
    const tooltips = page.locator('.v-tooltip .v-overlay__content');

    // On the way from the name to the badge
    await result.locator('.file-tree-name').hover();
    await expect(tooltips.filter({ hasText: SHOWN })).toBeVisible();
    await result.locator('.comment-count').hover();
    await expect(tooltips.filter({ hasText: '1 open comment thread' })).toBeVisible();
    await expect(tooltips.filter({ hasText: SHOWN })).toBeHidden();
  });

  test('comment on a search result that the tree has not loaded', async ({ page, api }) => {
    api.threads = [thread({ path: FILE, body: 'On accuracy' })];
    await openWorkspace(page);
    await page.getByRole('textbox', { name: 'Search files and folders…' }).fill('accuracy');
    await page
      .locator('.file-tree-row')
      .filter({ hasText: 'accuracy.yaml' })
      .locator('.comment-count')
      .click();

    await expect(page.locator('.comments-filter')).toContainText(SHOWN);
    await expect(page.getByRole('button', { name: 'Add Comment' })).toBeVisible();
  });

  test('comment on the open file from the editor', async ({ page, api }) => {
    api.threads = [thread({ path: '/README.md', body: 'On the readme' })];
    await openWorkspace(page);
    await row(page, 'glossary').click();
    await row(page, 'accuracy.yaml').click();
    await expect(page.locator('.editor-tabs .v-tab--selected')).toContainText('accuracy.yaml');

    // The tab tells the path
    await page.locator('.editor-tabs .v-tab--selected').hover();
    await expect(
      page
        .locator('.v-tooltip .v-overlay__content')
        .filter({ hasText: /^\s*glossary\/accuracy\.yaml\s*$/ }),
    ).toBeVisible();

    await page.getByRole('button', { name: /^Comments/ }).click();
    await page
      .locator('.v-overlay--active .v-list-item')
      .filter({ hasText: 'Add a comment' })
      .click();
    await page.getByLabel('Comment', { exact: true }).fill('From the editor');
    await page.getByRole('button', { name: 'Comment', exact: true }).click();
    await expect(threads(page)).toHaveCount(1);
    expect(api.threads.find((t) => t.comments[0].body === 'From the editor').path).toBe(FILE);

    // The bar counts the open threads, and shows those of the file only
    await page.getByRole('button', { name: `Remove the filter ${SHOWN}` }).click();
    await expect(threads(page)).toHaveCount(2);
    await page.getByRole('button', { name: /^Comments 1/ }).click();
    await page
      .locator('.v-overlay--active .v-list-item')
      .filter({ hasText: 'Show comments' })
      .click();
    await expect(page.locator('.comments-filter')).toContainText(SHOWN);
    await expect(threads(page)).toHaveCount(1);
  });

  test('the editor bar only shows comments that exist', async ({ page, api }) => {
    api.threads = [thread({ path: FILE, body: 'Resolved already', status: 'resolved' })];
    await openWorkspace(page);
    await row(page, 'README.md').click();
    const bar = page.getByRole('button', { name: /^Comments/ });
    await bar.click();
    await expect(page.locator('.v-overlay--active .v-list-item-title')).toHaveText([
      'Add a comment to the file',
    ]);
    await page.keyboard.press('Escape');

    // Resolved threads count as comments to show
    await row(page, 'glossary').click();
    await row(page, 'accuracy.yaml').click();
    await bar.click();
    await expect(page.locator('.v-overlay--active .v-list-item-title')).toHaveText([
      'Add a comment to the file',
      'Show comments',
    ]);
  });

  test('viewers can show the comments of the open file, not add one', async ({ page, api }) => {
    api.workspaces[0].viewer_role = 'readonly';
    api.threads = [thread({ path: FILE, body: 'On accuracy' })];
    await openWorkspace(page);
    await row(page, 'README.md').click();
    await expect(page.locator('.editor-tabs .v-tab--selected')).toContainText('README.md');
    await expect(page.getByRole('button', { name: /^Comments/ })).toHaveCount(0);

    await row(page, 'glossary').click();
    await row(page, 'accuracy.yaml').click();
    await page.getByRole('button', { name: /^Comments/ }).click();
    await expect(page.locator('.v-overlay--active .v-list-item-title')).toHaveText([
      'Show comments',
    ]);
  });

  test('the share page tells what the link allows', async ({ page, api }) => {
    api.sharePreviews.abc = {
      workspace_title: 'SR update',
      mode: 'comment',
      owner_display_name: 'jdoe',
    };
    await page.goto('/share/abc');

    await expect(page.getByText('Shared by jdoe')).toBeVisible();
    await expect(page.locator('.v-alert')).toContainText('You can view and comment');
    await expect(page.locator('.v-alert')).toContainText('Only the owner changes files.');
  });

  test('a reply draft survives its thread being hidden', async ({ page, api }) => {
    let socket;
    await page.routeWebSocket(/^ws:\/\/localhost:8099\//, (ws) => (socket = ws));
    const open = thread({ path: FILE, body: 'Is this right?', author: OTHER });
    api.threads = [open];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await threads(page).getByPlaceholder('Reply…').fill('Half a reply');
    await expect.poll(() => socket).toBeTruthy();

    // Someone else resolves it while resolved threads are hidden
    const resolved = { ...open, status: 'resolved', updated_at: '2026-10-04T09:00:00Z' };
    socket.send(
      JSON.stringify({
        type: 'thread.updated',
        ts: new Date().toISOString(),
        actor_user_id: OTHER.user_id,
        path: FILE,
        thread: resolved,
      }),
    );
    await expect(threads(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Show filters' }).click();
    await filterChip(page, 'Include resolved +1').click();
    await expect(threads(page).getByPlaceholder('Reply…')).toHaveValue('Half a reply');

    await threads(page).getByRole('button', { name: 'Reply' }).click();
    await expect(threads(page)).toContainText('Half a reply');
    await expect(threads(page).getByPlaceholder('Reply…')).toHaveValue('');
  });

  test('tells when the comments could not be loaded, and loads them again', async ({
    page,
    api,
  }) => {
    let socket;
    await page.routeWebSocket(/^ws:\/\/localhost:8099\//, (ws) => (socket = ws));
    api.threads = [thread({ path: FILE, body: 'On accuracy' })];
    const failing = (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ detail: 'Database unavailable' }),
      });
    await page.route('**/workspaces/ws-1/threads', failing);
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(page.getByText("The comments couldn't be loaded.")).toBeVisible();
    await expect(page.getByText('No comments yet.')).toHaveCount(0);

    // File changes still apply, without blaming them for the failed reload
    await expect.poll(() => socket).toBeTruthy();
    socket.send(
      JSON.stringify({
        type: 'file.created',
        ts: new Date().toISOString(),
        actor_user_id: 'user-1',
        path: '/glossary/precision.yaml',
        file: {
          name: 'precision.yaml',
          path: '/glossary/precision.yaml',
          is_directory: false,
          status: 'added',
        },
      }),
    );
    await page.getByRole('tab', { name: 'Files' }).click();
    await row(page, 'glossary').click();
    await expect(row(page, 'precision.yaml')).toBeVisible();
    await expect(page.getByText(/Failed to apply update/)).toHaveCount(0);

    await page.unroute('**/workspaces/ws-1/threads', failing);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(threads(page)).toContainText('On accuracy');
  });

  test('the Comments tab also counts open threads of missing files', async ({ page, api }) => {
    api.threads = [
      thread({ id: 't1', path: FILE, body: 'On accuracy' }),
      thread({ id: 't2', path: '/glossary/gone.yaml', body: 'Gone', outdated: true }),
      thread({ id: 't3', path: FILE, body: 'Done', status: 'resolved' }),
    ];
    await openWorkspace(page);
    await row(page, 'glossary').click();

    await expect(page.getByRole('tab', { name: /Comments/ }).locator('.v-badge')).toHaveText('2');
    await expect(row(page, 'accuracy.yaml').locator('.comment-count')).toHaveText('1');
  });

  test('a share link redeemed in another tab names the link', async ({ page, api }) => {
    let socket;
    await page.routeWebSocket(/^ws:\/\/localhost:8099\//, (ws) => (socket = ws));
    api.workspaces[0].viewer_role = 'readonly';
    await openWorkspace(page);
    await expect.poll(() => socket).toBeTruthy();

    api.workspaces[0].viewer_role = 'comment';
    socket.send(
      JSON.stringify({
        type: 'collaborator.updated',
        ts: new Date().toISOString(),
        actor_user_id: 'user-1',
        target_user_id: 'user-1',
        mode: 'comment',
      }),
    );
    await expect(
      page.getByText('A share link gave you more access to this workspace.'),
    ).toBeVisible();
    await expect(page.getByText('The owner changed your access')).toHaveCount(0);
  });
});

test.describe('Comments search and filters', () => {
  const search = (page) => page.getByRole('textbox', { name: 'Search comments…' });
  const result = (page) => page.getByText(/^\d+ of \d+ threads$/);
  // The checkbox of a file or folder in the tree, by its name and count
  const pathCheckbox = (page, text) =>
    page
      .locator('.comments-paths-menu .v-treeview-item')
      .filter({ hasText: text })
      .getByRole('checkbox');
  const badge = (page) =>
    page.locator('.v-field', { has: search(page) }).locator('.v-badge__badge');
  const highlights = (page) =>
    page.evaluate(() => CSS.highlights.get('comments-search')?.size ?? 0);

  test('search and filters narrow the threads', async ({ page, api }) => {
    api.threads = [
      thread({ id: 't1', path: FILE, body: 'Cite ISO 19157 here', author: OTHER }),
      thread({ id: 't2', path: '/README.md', body: 'Typo in the title' }),
      thread({
        id: 't3',
        path: '/glossary/gone.yaml',
        body: 'Merge?',
        author: OTHER,
        outdated: true,
      }),
      thread({ id: 't4', path: FILE, body: 'Done', author: OTHER, status: 'resolved' }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    // Open threads by default, which isn't a filter set
    await expect(threads(page)).toHaveCount(3);
    await expect(result(page)).toHaveCount(0);
    await expect(badge(page)).toBeHidden();

    // Case-insensitive, with the matches highlighted and the counts following
    await search(page).fill('iso');
    await expect(threads(page)).toHaveCount(1);
    await expect(threads(page)).toContainText('Cite ISO 19157 here');
    await expect(result(page)).toHaveText('1 of 4 threads');
    await expect.poll(() => highlights(page)).toBe(1);
    await page.getByRole('button', { name: 'Show filters' }).click();
    await expect(filterChip(page, 'Include resolved +0')).toBeVisible();

    // Also across the segments of a path
    await search(page).fill('glossary/acc');
    await expect(threads(page)).toHaveCount(1);
    await expect.poll(() => highlights(page)).toBe(1);

    await search(page).fill('nothing like this');
    await expect(page.getByText('No comments match.')).toBeVisible();
    await search(page).fill('');
    await expect(threads(page)).toHaveCount(3);
    await expect.poll(() => highlights(page)).toBe(0);

    // Participated: started or replied to
    const cite = threads(page).filter({ hasText: 'Cite ISO' });
    await cite.getByPlaceholder('Reply…').fill('Will do.');
    await cite.getByRole('button', { name: 'Reply' }).click();
    await expect(cite).toContainText('Will do.');
    await expect(filterChip(page, 'Not yet 1')).toBeVisible();
    await filterChip(page, 'Participated 2').click();
    await expect(threads(page)).toHaveCount(2);
    await expect(threads(page).filter({ hasText: 'Merge?' })).toHaveCount(0);

    // Closed, the filters show as chips
    await page.getByRole('button', { name: 'Hide filters' }).click();
    await expect(badge(page)).toHaveText('1');
    await page.getByRole('button', { name: 'Remove the filter You: Participated' }).click();
    await expect(threads(page)).toHaveCount(3);

    await page.getByRole('button', { name: 'Show filters' }).click();
    await filterChip(page, 'Outdated 1').click();
    await expect(threads(page)).toHaveCount(1);
    await expect(threads(page)).toContainText('Merge?');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(threads(page)).toHaveCount(3);

    // Several files and folders, then also the resolved threads in them
    await page.getByRole('combobox', { name: 'Files / Folders' }).click();
    await pathCheckbox(page, /^glossary\s*2$/).check();
    await expect(threads(page)).toHaveCount(2);
    // A file in a checked folder replaces the folder, and the other way round
    await pathCheckbox(page, /^accuracy\.yaml\s*1$/).check();
    await expect(threads(page)).toHaveCount(1);
    await expect(pathCheckbox(page, /^glossary\s*2$/)).not.toBeChecked();
    await pathCheckbox(page, /^glossary\s*2$/).check();
    await expect(threads(page)).toHaveCount(2);
    await expect(pathCheckbox(page, /^accuracy\.yaml\s*1$/)).not.toBeChecked();
    await pathCheckbox(page, /^README\.md\s*1$/).check();
    await expect(threads(page)).toHaveCount(3);
    await page.keyboard.press('Escape');
    await filterChip(page, 'Include resolved +1').click();
    await expect(threads(page)).toHaveCount(4);
    await expect(result(page)).toHaveText('4 of 4 threads');

    await page.getByRole('button', { name: 'Hide filters' }).click();
    await expect(badge(page)).toHaveText('2');
    await expect(
      page.getByRole('button', { name: 'Remove the filter Include resolved' }),
    ).toBeVisible();
    await expect(page.locator('.comments-filter')).toHaveText(['glossary', 'README.md']);

    // Also hides the resolved threads again
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.locator('.comments-filter')).toHaveCount(0);
    await expect(threads(page)).toHaveCount(3);
    await expect(badge(page)).toBeHidden();
  });

  test('the only commented file of a folder stays a file in the filter', async ({ page, api }) => {
    api.threads = [
      thread({ id: 't1', path: FILE, body: 'On accuracy' }),
      thread({ id: 't2', path: '/README.md', body: 'On the readme' }),
    ];
    await openWorkspace(page);
    // Loads the file, which "Add Comment" needs
    await row(page, 'glossary').click();
    await expect(row(page, 'accuracy.yaml')).toBeVisible();
    await page.getByRole('tab', { name: /Comments/ }).click();
    await page.getByRole('button', { name: 'Show filters' }).click();
    await page.getByRole('combobox', { name: 'Files / Folders' }).click();
    await pathCheckbox(page, /^accuracy\.yaml\s*1$/).check();
    await expect(pathCheckbox(page, /^glossary\s*1$/)).not.toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.locator('.comments-path-chip')).toHaveCount(1);
    await expect(page.locator('.comments-path-chip')).toContainText('accuracy.yaml');
    await expect(page.getByRole('button', { name: 'Add Comment' })).toBeVisible();
  });

  test('the keyboard removes a file or folder from the filter', async ({ page, api }) => {
    api.threads = [
      thread({ id: 't1', path: FILE, body: 'On accuracy' }),
      thread({ id: 't2', path: '/README.md', body: 'On the readme' }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await page.getByRole('button', { name: 'Show filters' }).click();
    await page.getByRole('combobox', { name: 'Files / Folders' }).click();
    await pathCheckbox(page, /^glossary\s*1$/).check();
    await page.keyboard.press('Escape');
    await expect(threads(page)).toHaveCount(1);

    await page.getByRole('button', { name: 'Remove the filter glossary/' }).focus();
    await page.keyboard.press('Enter');
    await expect(threads(page)).toHaveCount(2);
    await expect(page.locator('.comments-paths-menu')).toBeHidden();

    // The field itself still opens the menu
    await page.getByRole('combobox', { name: 'Files / Folders' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.comments-paths-menu')).toBeVisible();
  });

  test('deleted comments keep their author searchable', async ({ page, api }) => {
    const started = thread({ id: 't1', path: FILE, body: 'Gone', author: OTHER });
    const [first] = started.comments;
    // A deleted comment with a reply after it stays as a placeholder
    started.comments = [
      { ...first, deleted: true },
      { ...first, id: 't1-c2', author: REPLIER, body: 'A reply' },
    ];
    api.threads = [started];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await search(page).fill('mmohr');
    await expect(threads(page)).toHaveCount(1);
    await search(page).fill('gone');
    await expect(threads(page)).toHaveCount(0);
  });

  test('the search looks at the comments as shown', async ({ page, api }) => {
    api.threads = [
      thread({ id: 't1', path: FILE, body: 'Cite **ISO** 19157 here' }),
      thread({ id: 't2', path: '/README.md', body: 'See [the spec](https://example.com/iso)' }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();

    // Across the formatting, highlighted as one match
    await search(page).fill('iso 19157');
    await expect(threads(page)).toHaveCount(1);
    await expect(threads(page)).toContainText('Cite ISO 19157 here');
    await expect.poll(() => highlights(page)).toBe(1);

    // In the hidden URL of a link, which marks the link
    await search(page).fill('example.com');
    await expect(threads(page)).toHaveCount(1);
    await expect
      .poll(() =>
        page.evaluate(() => [...CSS.highlights.get('comments-search')].map((r) => r.toString())),
      )
      .toEqual(['the spec']);
    await search(page).fill('the spec');
    await expect(threads(page)).toHaveCount(1);
    await expect.poll(() => highlights(page)).toBe(1);

    // Not across the shown text and the URL
    await search(page).fill('spec https');
    await expect(page.getByText('No comments match.')).toBeVisible();
  });

  test('whitespace and line breaks count as one space, as shown', async ({ page, api }) => {
    api.threads = [
      thread({ id: 't1', path: FILE, body: 'Cite ISO   19157\nin the next line' }),
      thread({ id: 't2', path: '/my  folder/notes.yaml', body: 'On the notes' }),
    ];
    const highlighted = () =>
      page.evaluate(() =>
        [...(CSS.highlights.get('comments-search') ?? [])].map((range) => range.toString()),
      );
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();

    for (const query of ['iso 19157', 'iso  19157']) {
      await search(page).fill(query);
      await expect(threads(page)).toHaveCount(1);
      await expect.poll(highlighted).toEqual(['ISO   19157']);
    }

    // Across the line break, but not as if it weren't there
    await search(page).fill('19157 in');
    await expect(threads(page)).toHaveCount(1);
    await expect.poll(highlighted).toEqual(['19157in']);
    await search(page).fill('19157in');
    await expect(page.getByText('No comments match.')).toBeVisible();
    await expect.poll(highlighted).toEqual([]);

    // Also in paths, e.g. when pasting one
    for (const query of ['my  folder/notes', 'my folder/notes']) {
      await search(page).fill(query);
      await expect(threads(page)).toHaveCount(1);
      await expect(threads(page)).toContainText('On the notes');
      await expect.poll(highlighted).toHaveLength(1);
    }
  });

  test('the kept search stays highlighted after Propose', async ({ page, api }) => {
    api.threads = [thread({ id: 't1', path: '/README.md', body: 'On the readme' })];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await search(page).fill('readme');
    // In the file name and the comment
    await expect.poll(() => highlights(page)).toBe(2);

    await page.getByRole('button', { name: 'Propose' }).click();
    await expect(page.locator('.changes-overview')).toBeVisible();
    await expect.poll(() => highlights(page)).toBe(0);
    await page.getByRole('button', { name: 'Editor' }).click();
    await expect(search(page)).toHaveValue('readme');
    await expect(threads(page)).toHaveCount(1);
    await expect.poll(() => highlights(page)).toBe(2);
  });

  test('switching tabs keeps the filters, a comment count replaces them', async ({ page, api }) => {
    api.threads = [
      thread({ id: 't1', path: FILE, body: 'On accuracy', author: OTHER }),
      thread({ id: 't2', path: FILE, body: 'Done', author: OTHER, status: 'resolved' }),
      thread({ id: 't3', path: '/README.md', body: 'On the readme', status: 'resolved' }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await search(page).fill('readme');
    await page.getByRole('button', { name: 'Show filters' }).click();
    await filterChip(page, 'Include resolved +1').click();
    await expect(threads(page)).toHaveCount(1);

    await page.getByRole('tab', { name: 'Files' }).click();
    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(search(page)).toHaveValue('readme');
    await expect(threads(page)).toHaveCount(1);

    await page.getByRole('tab', { name: 'Files' }).click();
    await row(page, 'glossary').click();
    await row(page, 'accuracy.yaml').locator('.comment-count').click();
    await expect(search(page)).toHaveValue('');
    await expect(threads(page)).toHaveCount(1);
    await expect(threads(page)).toContainText('On accuracy');
  });

  test('the search finds the quoted text', async ({ page, api }) => {
    const REQUIREMENT = '/requirements/general/metadata-machine-readable.yaml';
    api.threads = [
      thread({
        id: 't1',
        path: REQUIREMENT,
        body: 'Which?',
        anchor: anchor('machine readable', 33),
      }),
      thread({ id: 't2', path: FILE, body: 'Other' }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    // Not in the path, which has machine-readable
    await page.getByRole('textbox', { name: 'Search comments…' }).fill('machine readable');
    await expect(threads(page)).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => CSS.highlights.get('comments-search')?.size))
      .toBe(1);
  });
});

test.describe('Threads on text in the comments', () => {
  const REQUIREMENT = '/requirements/general/metadata-machine-readable.yaml';
  const TEXT =
    'title: Metadata Machine Readability\ndescription: Metadata shall be machine readable.\n';
  const on = (quote) => anchor(quote, TEXT.indexOf(quote));
  const newer = (minutes) => `2026-10-03T09:${String(minutes).padStart(2, '0')}:00Z`;

  test('threads are listed by file, then by the place of their text', async ({ page, api }) => {
    api.threads = [
      thread({
        id: 't1',
        path: REQUIREMENT,
        body: 'Gone',
        anchor: on('in XML'),
        created_at: newer(5),
      }),
      thread({
        id: 't2',
        path: REQUIREMENT,
        body: 'Second',
        anchor: on('machine readable'),
        created_at: newer(4),
      }),
      thread({
        id: 't3',
        path: REQUIREMENT,
        body: 'First',
        anchor: on('Machine'),
        created_at: newer(1),
      }),
      thread({ id: 't4', path: REQUIREMENT, body: 'Whole file', created_at: newer(2) }),
      thread({ id: 't5', path: '/README.md', body: 'Readme', created_at: newer(3) }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(threads(page).locator('.comment-body')).toHaveText([
      'Readme',
      'Whole file',
      'First',
      'Second',
      'Gone',
    ]);
  });

  test('a click on a thread shows its text, but not on its controls', async ({ page, api }) => {
    api.threads = [
      thread({ path: REQUIREMENT, body: 'Which format?', anchor: on('machine readable') }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();

    await threads(page).getByPlaceholder('Reply…').click();
    await expect(page.locator('.editor-tabs .v-tab')).toHaveCount(0);

    await threads(page).locator('.comment-body').click();
    await expect(page.locator('.cm-comment-mark-focused')).toHaveText('machine readable');
    await expect(threads(page)).toHaveClass(/comment-thread--focused/);
  });

  test('long quotes show their beginning and end', async ({ page, api }) => {
    const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    api.files.set(REQUIREMENT, { content: `description: ${words}\n` });
    api.threads = [thread({ path: REQUIREMENT, body: 'Long', anchor: anchor(words, 13) })];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();

    const quote = threads(page).locator('.comment-quote');
    await expect(quote).toContainText(/^word0 .* \[…\] .* word59$/);
    await expect(quote).not.toContainText('word30 ');
    await threads(page).getByRole('button', { name: 'Show all' }).click();
    await expect(quote).toHaveText(words);
    await threads(page).getByRole('button', { name: 'Show less' }).click();
    await expect(quote).toContainText('[…]');
  });

  test('the comments of a file follow the file open in the editor', async ({ page, api }) => {
    api.threads = [
      thread({ id: 't1', path: FILE, body: 'On accuracy' }),
      thread({ id: 't2', path: '/README.md', body: 'On the readme' }),
    ];
    await openWorkspace(page);
    await row(page, 'glossary').click();
    await row(page, 'accuracy.yaml').locator('.comment-count').click();
    await expect(page.locator('.comments-filter')).toHaveText([SHOWN]);

    await page.getByRole('tab', { name: 'Files' }).click();
    await row(page, 'README.md').click();
    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(page.locator('.comments-filter')).toHaveText(['README.md']);
    await expect(threads(page)).toHaveText([/On the readme/]);

    // Changed by hand, the filter stays
    await page.getByRole('button', { name: 'Remove the filter README.md' }).click();
    await page.locator('.editor-tabs .v-tab').filter({ hasText: 'accuracy.yaml' }).click();
    await expect(page.locator('.comments-filter')).toHaveCount(0);
    await expect(threads(page)).toHaveCount(2);
  });
});

test.describe('Comments in the preview', () => {
  // The file of the preview's Edit link
  const SECTION = '/requirements/general/unused.yaml';
  const preview = (page) => page.frameLocator('.preview-iframe');
  const count = (page) => preview(page).locator('a.comment-count');

  test('commenters comment on a file from the preview', async ({ page, api }) => {
    api.workspaces[0].viewer_role = 'comment';
    await openWorkspace(page);
    await expect(count(page)).toBeHidden();

    await preview(page).getByRole('link', { name: 'Comment', exact: true }).click();
    await page.getByLabel('Comment', { exact: true }).fill('Is this still needed?');
    await page.getByRole('button', { name: 'Comment', exact: true }).click();

    await expect(threads(page)).toContainText('Is this still needed?');
    expect(api.threads[0].path).toBe(SECTION);
    await expect(page.locator('.comments-filter')).toContainText(
      'requirements/general/unused.yaml',
    );
    // Red, as open threads still need work
    await expect(preview(page).getByRole('link', { name: '1 open comment thread' })).toHaveText(
      '1',
    );
    await expect(count(page)).toHaveCSS('background-color', 'rgb(176, 0, 32)');
    await expect(page).toHaveURL(/\/workspaces\/ws-1$/);
  });

  test('viewers see the counts, and open the comments from them', async ({ page, api }) => {
    api.workspaces[0].viewer_role = 'readonly';
    api.threads = [
      thread({ id: 't1', path: SECTION, body: 'First', author: OTHER }),
      thread({ id: 't2', path: SECTION, body: 'Second', author: OTHER }),
      thread({ id: 't3', path: SECTION, body: 'Done', author: OTHER, status: 'resolved' }),
    ];
    await openWorkspace(page);

    await expect(count(page)).toHaveText('2');
    await expect(preview(page).getByRole('link', { name: 'Comment', exact: true })).toBeHidden();
    await preview(page).getByRole('link', { name: '2 open comment threads' }).click();

    await expect(page.locator('.comments-filter')).toContainText(
      'requirements/general/unused.yaml',
    );
    await expect(threads(page)).toHaveCount(2);
    await expect(page.locator('.editor-tabs .v-tab--selected')).toContainText('unused.yaml');
  });

  test('the counts and links follow live changes without a new preview', async ({ page, api }) => {
    let socket;
    await page.routeWebSocket(/^ws:\/\/localhost:8099\//, (ws) => (socket = ws));
    await openWorkspace(page);
    await expect(preview(page).getByRole('link', { name: 'Comment', exact: true })).toBeVisible();
    await expect.poll(() => socket).toBeTruthy();
    const previews = api.requests.filter((r) => r.path.includes('/previews')).length;

    const send = (type, fields) =>
      socket.send(
        JSON.stringify({
          type,
          ts: new Date().toISOString(),
          actor_user_id: OTHER.user_id,
          path: SECTION,
          ...fields,
        }),
      );
    const live = thread({ id: 'live', path: SECTION, body: 'Live', author: OTHER });
    send('thread.created', { thread: live });
    await expect(count(page)).toHaveText('1');

    send('thread.updated', {
      thread: { ...live, status: 'resolved', updated_at: '2026-10-04T09:00:00Z' },
    });
    await expect(count(page)).toBeHidden();

    // A tracked delete keeps the file in the tree as deleted
    send('file.deleted', {
      tracked: true,
      file: { name: 'unused.yaml', path: SECTION, is_directory: false, status: 'deleted' },
    });
    await expect(preview(page).getByRole('link', { name: 'Comment', exact: true })).toBeHidden();
    expect(api.requests.filter((r) => r.path.includes('/previews')).length).toBe(previews);
  });

  test('a field of a file is commented as the whole file', async ({ page, api }) => {
    api.previewHtml =
      '<!doctype html><html><head></head><body><h1>NRB preview</h1>' +
      `<a name="${SECTION}"></a><button class="edit" value="${SECTION}#/description">Edit</button>` +
      '</body></html>';
    api.threads = [thread({ id: 't1', path: SECTION, body: 'First', author: OTHER })];
    await openWorkspace(page);

    await expect(count(page)).toHaveText('1');
    await preview(page).getByRole('link', { name: 'Comment', exact: true }).click();
    await page.getByLabel('Comment', { exact: true }).fill('And this field?');
    await page.getByRole('button', { name: 'Comment', exact: true }).click();

    await expect(count(page)).toHaveText('2');
    expect(api.threads.map((t) => t.path)).toEqual([SECTION, SECTION]);
  });

  test('a Comment link opened in a new tab asks for the comment', async ({ page }) => {
    await page.goto('/workspaces/ws-1#comment=%2Frequirements%2Fgeneral%2Funused.yaml');

    await expect(page.getByLabel('Comment', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/workspaces\/ws-1$/);
  });
});

test.describe('Comments in Propose', () => {
  const panel = (page, path) =>
    page.locator('.changes-overview .v-expansion-panel').filter({ hasText: path });

  test('counts the open threads on the changed files', async ({ page, api }) => {
    // Repo-relative, as the server sends them
    api.diffs = [
      { path: 'glossary/accuracy.yaml', status: 'modified' },
      { path: 'glossary/gone.yaml', status: 'deleted' },
      { path: 'README.md', status: 'modified' },
    ];
    api.threads = [
      thread({ id: 't1', path: FILE, body: 'On accuracy' }),
      thread({ id: 't2', path: FILE, body: 'Done', status: 'resolved' }),
      thread({ id: 't3', path: '/glossary/gone.yaml', body: 'Gone', outdated: true }),
      thread({ id: 't4', path: '/pfs/NRB/document.yaml', body: 'Unchanged file' }),
    ];
    await page.goto('/workspaces/ws-1/propose');

    await expect(panel(page, SHOWN).locator('.comment-count')).toHaveText('1');
    // Red, like the preview's counts
    await expect(panel(page, SHOWN).locator('.comment-count')).toHaveCSS(
      'background-color',
      'rgb(176, 0, 32)',
    );
    // A deleted file keeps its threads
    await expect(panel(page, 'glossary/gone.yaml').locator('.comment-count')).toHaveText('1');
    await expect(panel(page, 'README.md').locator('.comment-count')).toHaveCount(0);
    await expect(page.locator('.changes-overview h2').first()).toContainText(
      'List of Changes 2 open comment threads',
    );
  });

  test('a count opens the file and its comments in the editor', async ({ page, api }) => {
    api.diffs = [{ path: 'glossary/accuracy.yaml', status: 'modified' }];
    api.threads = [
      thread({ id: 't1', path: FILE, body: 'On accuracy' }),
      thread({ id: 't2', path: '/README.md', body: 'On the readme' }),
    ];
    await page.goto('/workspaces/ws-1/propose');
    await panel(page, SHOWN).locator('.comment-count').click();

    await expect(page).toHaveURL(/\/workspaces\/ws-1$/);
    await expect(page.locator('.comments-filter')).toContainText(SHOWN);
    await expect(threads(page)).toHaveCount(1);
    await expect(page.locator('.editor-tabs .v-tab--selected')).toContainText('accuracy.yaml');
  });

  test('the count of a deleted file opens only its comments', async ({ page, api }) => {
    api.diffs = [{ path: 'glossary/gone.yaml', status: 'deleted' }];
    api.threads = [thread({ path: '/glossary/gone.yaml', body: 'Gone', outdated: true })];
    api.status.set('/glossary/gone.yaml', 'deleted');
    await page.goto('/workspaces/ws-1/propose');
    await panel(page, 'glossary/gone.yaml').locator('.comment-count').click();

    await expect(page.locator('.comments-filter')).toContainText('glossary/gone.yaml');
    await expect(threads(page)).toHaveCount(1);
    await expect(page.locator('.editor-tabs .v-tab')).toHaveCount(0);
  });
});

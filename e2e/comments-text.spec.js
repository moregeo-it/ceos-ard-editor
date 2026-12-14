import { anchor, test, expect, thread } from './support/mock-api';

const README = '/README.md';
const REQUIREMENT = '/requirements/general/metadata-machine-readable.yaml';
const REQUIREMENT_TEXT =
  'title: Metadata Machine Readability\ndescription: Metadata shall be machine readable.\n';
// Opens in the form editor of the CEOS-ARD type
const GLOSSARY = '/glossary/accuracy.yaml';

const row = (page, name) =>
  page
    .locator('.file-tree-row')
    .filter({ has: page.locator('.file-tree-name').getByText(name, { exact: true }) });

const threads = (page) => page.locator('.comment-thread');
const marks = (page) => page.locator('.cm-comment-mark');
const commentButton = (page) => page.locator('.cm-comment-button');
const field = (page, pointer) => page.locator(`[data-comment-field="${pointer}"]`);
const selectionButton = (page) => page.locator('.comment-field-selection-button');
const fieldButton = (page, pointer) =>
  field(page, pointer).getByRole('button', { name: 'Add a comment to the field' });

async function openWorkspace(page) {
  await page.goto('/workspaces/ws-1');
  await expect(row(page, 'glossary')).toBeVisible();
}

async function openFile(page, ...names) {
  for (const name of names) {
    await row(page, name).click();
  }
  await expect(page.locator('.editor-tabs .v-tab--selected')).toContainText(names.at(-1));
}

const openRequirement = (page) =>
  openFile(page, 'requirements', 'general', 'metadata-machine-readable.yaml');

/** Select the first occurrence of `text` in the source code editor, as a user would. */
async function selectInEditor(page, text) {
  await page.locator('.cm-content').click();
  await page.evaluate((text) => {
    const content = document.querySelector('.cm-content');
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent.indexOf(text);
      if (index !== -1) {
        document.getSelection().setBaseAndExtent(node, index, node, index + text.length);
        return;
      }
    }
    throw new Error(`Not in the editor: ${text}`);
  }, text);
}

/** Select `text` in a field of the form editor. */
async function selectInField(page, label, text) {
  const field = page.getByLabel(label, { exact: true });
  await field.focus();
  await field.evaluate((input, text) => {
    const start = input.value.indexOf(text);
    input.setSelectionRange(start, start + text.length);
    input.dispatchEvent(new Event('select', { bubbles: true }));
  }, text);
}

async function sendComment(page, text) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Comment', { exact: true }).fill(text);
  await dialog.getByRole('button', { name: 'Comment', exact: true }).click();
}

/** The start and end of the selection in a field, or of its cursor. */
const fieldSelection = (locator) =>
  locator.evaluate((input) => [input.selectionStart, input.selectionEnd]);

const domSelection = (page) => page.evaluate(() => document.getSelection().toString());

/** The middle of the first occurrence of `text` in the source code editor, on the screen. */
async function textBox(page, text) {
  await expect(page.locator('.cm-content')).toContainText(text);
  return page.evaluate((text) => {
    const walker = document.createTreeWalker(
      document.querySelector('.cm-content'),
      NodeFilter.SHOW_TEXT,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent.indexOf(text);
      if (index !== -1) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + text.length);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        return { left, right, y: (top + bottom) / 2 };
      }
    }
    throw new Error(`Not in the editor: ${text}`);
  }, text);
}

// A long file, with the text of a thread far down
const LONG_TEXT = `${Array.from({ length: 150 }, (_, i) => `Line ${i + 1}`).join('\n')}\nThe commented text\n`;

/** Delay the saves of files, as a slow connection does. */
const slowSaves = (page) =>
  page.route('**/files/**', async (route) => {
    if (route.request().method() === 'PUT') {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await route.fallback();
  });

/** The selection of the last thread started, once its request arrived. */
async function createdSelection(api) {
  const created = () =>
    api.requests.findLast((r) => r.method === 'POST' && r.path.endsWith('/threads'));
  await expect.poll(created).toBeTruthy();
  return JSON.parse(created().body).selection;
}

test.describe('Comments on selected text', () => {
  test('comment on text selected in the source code editor', async ({ page, api }) => {
    // An emoji before the selection: offsets count UTF-16 code units, as JavaScript does
    api.files.set(README, { content: '# CEOS-ARD 😀 with a readme text\n' });
    await openWorkspace(page);
    await openFile(page, 'README.md');

    await selectInEditor(page, 'readme text');
    await commentButton(page).click();
    await expect(page.locator('.comment-quote')).toHaveText('readme text');
    await sendComment(page, 'Which readme?');

    const from = '# CEOS-ARD 😀 with a '.length;
    expect(await createdSelection(api)).toEqual({
      view: 'source',
      from,
      to: from + 11,
      text: 'readme text',
    });

    // The text is marked, and the thread shows it, focused in the comments of the file
    await expect(marks(page)).toHaveText('readme text');
    await expect(threads(page)).toHaveCount(1);
    await expect(threads(page)).toHaveClass(/comment-thread--focused/);
    await expect(threads(page).locator('.comment-quote')).toHaveText('readme text');
    await expect(page.locator('.comments-filter')).toContainText('README.md');
  });

  test('the toolbar comments on the selection', async ({ page, api }) => {
    await openWorkspace(page);
    await openRequirement(page);

    await selectInEditor(page, 'machine readable');
    await page.getByRole('button', { name: /^Comments/ }).click();
    await page
      .locator('.v-overlay--active .v-list-item')
      .filter({ hasText: 'Add a comment to the selected text' })
      .click();
    await sendComment(page, 'In which format?');
    const from = REQUIREMENT_TEXT.indexOf('machine readable');
    expect(await createdSelection(api)).toMatchObject({ view: 'source', from, to: from + 16 });
  });

  test('clicking marked text shows its thread', async ({ page, api }) => {
    const from = REQUIREMENT_TEXT.indexOf('machine readable');
    api.threads = [
      thread({ path: README, body: 'On the readme' }),
      thread({
        id: 'thread-2',
        path: REQUIREMENT,
        body: 'In which format?',
        anchor: anchor('machine readable', from),
      }),
    ];
    await openWorkspace(page);
    await openRequirement(page);

    await marks(page).click();
    await expect(page.getByRole('tab', { name: /Comments/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(threads(page)).toHaveCount(1);
    await expect(threads(page)).toHaveClass(/comment-thread--focused/);
    await expect(page.locator('.cm-comment-mark-focused')).toHaveText('machine readable');
  });

  test('clicking the quote of a thread shows its text', async ({ page, api }) => {
    const from = REQUIREMENT_TEXT.indexOf('machine readable');
    api.threads = [
      thread({
        path: REQUIREMENT,
        body: 'Which format?',
        anchor: anchor('machine readable', from),
      }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();

    await threads(page).locator('.comment-quote').click();
    await expect(page.locator('.editor-tabs .v-tab--selected')).toContainText(
      'metadata-machine-readable.yaml',
    );
    // Marked, with the cursor at its start: selecting it would highlight other matches
    await expect(page.locator('.cm-comment-mark-focused')).toHaveText('machine readable');
    await expect(page.locator('.cm-content')).toBeFocused();
    expect(await domSelection(page)).toBe('');
    await expect(commentButton(page)).toHaveCount(0);
  });

  test('unsaved changes must be saved before commenting on text', async ({ page, api }) => {
    await openWorkspace(page);
    await openRequirement(page);
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('# More');

    await selectInEditor(page, 'machine readable');
    await expect(commentButton(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(commentButton(page)).toHaveText('Save your changes to comment on selected text');
    // Playwright doesn't click what is aria-disabled
    await commentButton(page).dispatchEvent('click');
    await expect(page.getByLabel('Comment', { exact: true })).toHaveCount(0);
    expect(api.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/threads'))).toEqual(
      [],
    );
  });

  test('marks follow the text while typing and after saving', async ({ page, api }) => {
    const from = REQUIREMENT_TEXT.indexOf('machine readable');
    api.threads = [
      thread({
        path: REQUIREMENT,
        body: 'Which format?',
        anchor: anchor('machine readable', from),
      }),
    ];
    await openWorkspace(page);
    await openRequirement(page);
    await expect(marks(page)).toHaveText('machine readable');

    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.type('# A new first line\n');
    await expect(marks(page)).toHaveText('machine readable');

    // Saving reloads the threads of the file, where the server found the text now
    await page.keyboard.press('ControlOrMeta+s');
    await expect
      .poll(() => api.requests.some((r) => r.method === 'GET' && r.search.includes('path=')))
      .toBe(true);
    await expect(marks(page)).toHaveText('machine readable');

    // Text that is gone isn't marked, and the thread tells why
    await selectInEditor(page, 'machine readable');
    await page.keyboard.type('in JSON');
    await page.keyboard.press('ControlOrMeta+s');
    await expect(marks(page)).toHaveCount(0);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(threads(page).getByText('Text not found')).toBeVisible();
    await expect(threads(page).locator('.comment-quote')).not.toHaveAttribute('role', 'link');
  });

  test('marks follow a save in another tab', async ({ page, api }) => {
    let socket;
    await page.routeWebSocket(/^ws:\/\/localhost:8099\//, (ws) => (socket = ws));
    const from = REQUIREMENT_TEXT.indexOf('machine readable');
    api.threads = [
      thread({
        path: REQUIREMENT,
        body: 'Which format?',
        anchor: anchor('machine readable', from),
      }),
    ];
    await openWorkspace(page);
    await openRequirement(page);
    await expect(marks(page)).toHaveText('machine readable');

    // The new text and the new positions arrive in either order
    api.files.set(REQUIREMENT, { content: `# A new first line\n${REQUIREMENT_TEXT}` });
    await expect.poll(() => socket).toBeTruthy();
    socket.send(
      JSON.stringify({
        type: 'file.saved',
        ts: new Date().toISOString(),
        actor_user_id: 'user-2',
        path: REQUIREMENT,
        file: api.item(REQUIREMENT, false),
      }),
    );
    await expect(page.locator('.cm-content')).toContainText('A new first line');
    await expect(marks(page)).toHaveText('machine readable');
  });

  test('viewers see the marks, without a comment button', async ({ page, api }) => {
    api.workspaces[0].viewer_role = 'readonly';
    const from = REQUIREMENT_TEXT.indexOf('machine readable');
    api.threads = [
      thread({
        path: REQUIREMENT,
        body: 'Which format?',
        anchor: anchor('machine readable', from),
      }),
    ];
    await openWorkspace(page);
    await openRequirement(page);

    await expect(marks(page)).toHaveText('machine readable');
    await selectInEditor(page, 'Metadata shall');
    await expect(commentButton(page)).toHaveCount(0);
  });

  test('resolved threads and text that is gone are not marked', async ({ page, api }) => {
    api.threads = [
      thread({
        path: REQUIREMENT,
        body: 'Resolved',
        status: 'resolved',
        anchor: anchor('machine readable', 0),
      }),
      thread({ id: 'thread-2', path: REQUIREMENT, body: 'Gone', anchor: anchor('in XML', 0) }),
    ];
    await openWorkspace(page);
    await openRequirement(page);
    await expect(page.locator('.cm-content')).toContainText('machine readable');
    await expect(marks(page)).toHaveCount(0);

    await page.getByRole('tab', { name: /Comments/ }).click();
    await expect(threads(page)).toHaveCount(1);
    await expect(threads(page).getByText('Text not found')).toBeVisible();
    await expect(threads(page).getByText('File missing')).toHaveCount(0);
  });

  test('the comment button appears once the selection is finished', async ({ page }) => {
    await openWorkspace(page);
    await openRequirement(page);

    // With the mouse
    const box = await textBox(page, 'machine readable');
    await page.mouse.move(box.left + 1, box.y);
    await page.mouse.down();
    await page.mouse.move(box.right - 1, box.y, { steps: 5 });
    await expect.poll(() => domSelection(page)).not.toBe('');
    await expect(commentButton(page)).toHaveCount(0);
    await page.mouse.up();
    await expect(commentButton(page)).toBeVisible();

    // With Shift and the arrow keys
    await page.mouse.click(box.left + 1, box.y);
    await expect(commentButton(page)).toHaveCount(0);
    await page.keyboard.down('Shift');
    for (let i = 0; i < 7; i++) {
      await page.keyboard.press('ArrowRight');
    }
    await expect.poll(() => domSelection(page)).toBe('machine');
    await expect(commentButton(page)).toHaveCount(0);
    await page.keyboard.up('Shift');
    await expect(commentButton(page)).toBeVisible();
  });

  test('the comment button stays in view for long selections', async ({ page, api }) => {
    api.files.set(README, { content: LONG_TEXT });
    await openWorkspace(page);
    await openFile(page, 'README.md');

    // The end where the cursor is lies out of view, the other end is in view
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.press('ControlOrMeta+a');
    await expect(commentButton(page)).toBeInViewport();

    // Neither end is in view
    await page.locator('.cm-scroller').evaluate((scroller) => (scroller.scrollTop = 1500));
    await expect(commentButton(page)).toBeInViewport();
  });

  test('clicking text of several threads shows all of them', async ({ page, api }) => {
    const from = REQUIREMENT_TEXT.indexOf('machine readable');
    api.threads = [
      thread({
        id: 't1',
        path: REQUIREMENT,
        body: 'First',
        anchor: anchor('machine readable', from),
      }),
      thread({ id: 't2', path: REQUIREMENT, body: 'Second', anchor: anchor('machine', from) }),
      thread({ id: 't3', path: REQUIREMENT, body: 'Elsewhere', anchor: anchor('Metadata', 7) }),
    ];
    await openWorkspace(page);
    await openRequirement(page);

    const box = await textBox(page, 'mach');
    await page.mouse.click((box.left + box.right) / 2, box.y);
    await expect(page.locator('.comment-thread--focused')).toHaveCount(2);
    await expect(page.locator('.comment-thread--focused')).toContainText(['First', 'Second']);
  });

  test('marks stay while typing during a save', async ({ page, api }) => {
    const from = REQUIREMENT_TEXT.indexOf('machine readable');
    api.threads = [
      thread({ path: REQUIREMENT, body: 'Which?', anchor: anchor('machine readable', from) }),
    ];
    await slowSaves(page);
    await openWorkspace(page);
    await openRequirement(page);
    await expect(marks(page)).toHaveText('machine readable');

    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.type('# Saved\n');
    // Saved, and the threads of the file reloaded with the positions in the saved text
    const reloaded = page.waitForResponse((response) => response.url().includes('path='));
    await page.keyboard.press('ControlOrMeta+s');
    await page.keyboard.type('# Typed while saving\n');
    await reloaded;
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await expect(page.locator('.editor-tabs .v-tab--selected')).toContainText('*');
    await expect(marks(page)).toHaveText('machine readable');
  });

  test('a save elsewhere keeps the marks of unsaved edits here', async ({ page, api }) => {
    let socket;
    await page.routeWebSocket(/^ws:\/\/localhost:8099\//, (ws) => (socket = ws));
    const from = REQUIREMENT_TEXT.indexOf('machine readable');
    api.threads = [
      thread({ path: REQUIREMENT, body: 'Which?', anchor: anchor('machine readable', from) }),
    ];
    await openWorkspace(page);
    await openRequirement(page);
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.type('# Unsaved\n');

    // Saved in another tab with other lines before the text
    api.files.set(REQUIREMENT, { content: `# Saved elsewhere\n# Two lines\n${REQUIREMENT_TEXT}` });
    await expect.poll(() => socket).toBeTruthy();
    socket.send(
      JSON.stringify({
        type: 'file.saved',
        ts: new Date().toISOString(),
        actor_user_id: 'user-2',
        path: REQUIREMENT,
        file: api.item(REQUIREMENT, false),
      }),
    );
    await expect(page.getByText('was saved elsewhere')).toBeVisible();
    await expect(marks(page)).toHaveText('machine readable');
  });

  test('shows the text of a thread in a form that is not shown', async ({ page, api }) => {
    api.threads = [
      thread({
        path: GLOSSARY,
        body: 'Which agreement?',
        anchor: anchor('agreement', 30, { view: 'form', field: '/description' }),
      }),
    ];
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');
    await expect(page.getByLabel('Description', { exact: true })).toBeVisible();
    await openFile(page, 'README.md');

    await page.getByRole('tab', { name: /Comments/ }).click();
    await threads(page).locator('.comment-quote').click();
    const description = page.getByLabel('Description', { exact: true });
    await expect(description).toBeFocused();
    const start = 'Closeness of '.length;
    expect(await fieldSelection(description)).toEqual([start, start]);
  });

  test('offers to reload a file that changed since the text was selected', async ({
    page,
    api,
  }) => {
    api.selectionConflict = 'The file changed since it was loaded.';
    await openWorkspace(page);
    await openRequirement(page);
    api.files.set(REQUIREMENT, { content: `# Changed elsewhere\n${REQUIREMENT_TEXT}` });

    await selectInEditor(page, 'machine readable');
    await commentButton(page).click();
    await sendComment(page, 'Which format?');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('The file changed since it was loaded.')).toBeVisible();

    await dialog.getByRole('button', { name: 'Reload file' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.cm-content')).toContainText('Changed elsewhere');

    // The comment is kept for the text selected again
    await selectInEditor(page, 'machine readable');
    await commentButton(page).click();
    await expect(page.getByLabel('Comment', { exact: true })).toHaveValue('Which format?');
    await page.getByRole('dialog').getByRole('button', { name: 'Comment', exact: true }).click();
    await expect(threads(page)).toHaveCount(1);
  });
});

test.describe('Comments on text in forms', () => {
  test('commenters select text in a read-only form', async ({ page, api }) => {
    api.workspaces[0].viewer_role = 'comment';
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');

    await expect(page.locator('.read-only-note')).toHaveText(
      'Read only. To comment, select text in a field or use the button beside it.',
    );
    const description = page.getByLabel('Description', { exact: true });
    // Looks disabled, but stays readonly to keep its text selectable
    await expect(description).toBeEnabled();
    await expect(description).toHaveAttribute('readonly');
    await expect(page.locator('[data-comment-field="/description"] .v-input')).toHaveClass(
      /v-input--disabled/,
    );

    await selectInField(page, 'Description', 'agreement');
    await selectionButton(page).click();
    await expect(page.locator('.comment-quote')).toHaveText('agreement');
    await sendComment(page, 'Which agreement?');

    expect(await createdSelection(api)).toEqual({
      view: 'form',
      field: '/description',
      text: 'agreement',
      prefix: 'Closeness of ',
      suffix: '.',
    });
    // The field counts the thread
    await expect(page.locator('.comment-field-marker')).toHaveText('1');
  });

  test('the button beside a field comments on all of its text', async ({ page, api }) => {
    api.workspaces[0].viewer_role = 'comment';
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');
    await expect(selectionButton(page)).toHaveCount(0);

    await fieldButton(page, '/description').click();
    await expect(page.locator('.comment-quote')).toHaveText('Closeness of agreement.');
    await sendComment(page, 'Too vague');

    expect(await createdSelection(api)).toEqual({
      view: 'form',
      field: '/description',
      text: 'Closeness of agreement.',
      prefix: '',
      suffix: '',
    });
  });

  test('the button at the selection is above the selected text', async ({ page, api }) => {
    api.workspaces[0].viewer_role = 'comment';
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');

    await selectInField(page, 'Description', 'agreement');
    const button = selectionButton(page);
    await expect(button).toHaveText('Comment');
    const input = await page.getByLabel('Description', { exact: true }).boundingBox();
    const box = await button.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(input.y + 12);
    expect(box.x).toBeGreaterThan(input.x + 40);
    expect(box.x).toBeLessThan(input.x + input.width);

    await page.getByLabel('Term', { exact: true }).focus();
    await expect(button).toHaveCount(0);
  });

  for (const role of ['owner', 'comment', 'readonly']) {
    test(`all fields line up for the ${role} role`, async ({ page, api }) => {
      api.workspaces[0].viewer_role = role;
      await openWorkspace(page);
      await openFile(page, 'glossary', 'accuracy.yaml');
      await expect(page.getByLabel('Description', { exact: true })).toBeVisible();

      const rightEdges = await page
        .locator('.json-schema-editor .v-field')
        .evaluateAll((fields) => fields.map((field) => field.getBoundingClientRect().right));
      expect(rightEdges.length).toBeGreaterThan(2);
      expect(new Set(rightEdges).size).toBe(1);
    });
  }

  test('buttons beside other fields line up with the comment buttons', async ({ page, api }) => {
    api.workspaces[0].viewer_role = 'owner';
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');

    const center = async (locator) => {
      const box = await locator.boundingBox();
      return box.x + box.width / 2;
    };
    const upload = page.getByRole('button', { name: /^Upload to/ });
    expect(await center(upload)).toBeCloseTo(await center(fieldButton(page, '/description')), 0);
  });

  test('opening a form does not change the file', async ({ page, api }) => {
    // Writing the data back would add the final line break
    api.files.set(GLOSSARY, { content: 'term: Accuracy\ndescription: Closeness of agreement.' });
    for (const role of ['owner', 'comment']) {
      api.workspaces[0].viewer_role = role;
      await openWorkspace(page);
      await openFile(page, 'glossary', 'accuracy.yaml');
      await expect(page.getByLabel('Description', { exact: true })).toHaveValue(
        'Closeness of agreement.',
      );
      await expect(page.locator('.editor-tabs .v-tab--selected')).not.toContainText('*');

      await selectInField(page, 'Description', 'agreement');
      await expect(selectionButton(page)).not.toHaveAttribute('aria-disabled', 'true');
    }
  });

  test('the form tells viewers it is read only, and the owner nothing', async ({ page, api }) => {
    api.workspaces[0].viewer_role = 'readonly';
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');
    await expect(page.locator('.read-only-note')).toHaveText('Read only.');

    api.workspaces[0].viewer_role = 'owner';
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');
    await expect(page.getByLabel('Description', { exact: true })).toBeVisible();
    await expect(page.locator('.read-only-note')).toHaveCount(0);
  });

  test('the marker of a field shows its thread and its text', async ({ page, api }) => {
    api.threads = [
      thread({ path: README, body: 'On the readme' }),
      thread({
        id: 'thread-2',
        path: GLOSSARY,
        body: 'Which agreement?',
        anchor: anchor('agreement', 30, { view: 'form', field: '/description' }),
      }),
    ];
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');

    const marker = page.locator('.comment-field-marker');
    await expect(marker).toHaveClass(/v-btn--variant-tonal/);
    await marker.click();
    await expect(threads(page)).toHaveCount(1);
    await expect(threads(page)).toHaveClass(/comment-thread--focused/);
    await expect(marker).toHaveClass(/v-btn--variant-flat/);

    // The cursor at the start of the text, which isn't selected
    const description = page.getByLabel('Description', { exact: true });
    await expect(description).toBeFocused();
    const start = 'Closeness of '.length;
    expect(await fieldSelection(description)).toEqual([start, start]);
    await expect(selectionButton(page)).toHaveCount(0);
  });

  test('the quote shows the text in its field', async ({ page, api }) => {
    api.threads = [
      thread({
        path: GLOSSARY,
        body: 'Which agreement?',
        anchor: anchor('agreement', 30, { view: 'form', field: '/description' }),
      }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await threads(page).locator('.comment-quote').click();

    const description = page.getByLabel('Description', { exact: true });
    await expect(description).toBeFocused();
    const start = 'Closeness of '.length;
    expect(await fieldSelection(description)).toEqual([start, start]);
  });

  test('text the form does not show is shown in the source', async ({ page, api }) => {
    // Selected across the fields in the source
    api.threads = [
      thread({
        path: GLOSSARY,
        body: 'Both?',
        anchor: anchor('Accuracy\ndescription', 6),
      }),
    ];
    await openWorkspace(page);
    await page.getByRole('tab', { name: /Comments/ }).click();
    await threads(page).locator('.comment-quote').click();

    await expect(page.locator('.cm-comment-mark-focused').first()).toHaveText('Accuracy');
    expect(await domSelection(page)).toBe('');
  });

  test('the button at a selection in a field appears once it is finished', async ({
    page,
    api,
  }) => {
    api.workspaces[0].viewer_role = 'owner';
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');
    const description = page.getByLabel('Description', { exact: true });
    await description.focus();
    await description.evaluate((input) => input.setSelectionRange(13, 13));

    await page.keyboard.down('Shift');
    for (let i = 0; i < 9; i++) {
      await page.keyboard.press('ArrowRight');
    }
    expect(await fieldSelection(description)).toEqual([13, 22]);
    await expect(selectionButton(page)).toHaveCount(0);
    await page.keyboard.up('Shift');
    await expect(selectionButton(page)).toBeVisible();
  });

  test('the marker of a field shows all of its threads', async ({ page, api }) => {
    api.files.set(GLOSSARY, {
      content: 'term: Accuracy\ndescription: Closeness of agreement to agreement.\n',
    });
    const onField = { view: 'form', field: '/description' };
    api.threads = [
      // Told apart by the text after it
      thread({
        id: 't1',
        path: GLOSSARY,
        body: 'The second',
        anchor: { ...anchor('agreement', 30, onField), suffix: '.' },
      }),
      thread({
        id: 't2',
        path: GLOSSARY,
        body: 'The field',
        anchor: anchor('Closeness', 13, onField),
      }),
    ];
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');

    await page.locator('.comment-field-marker').click();
    await expect(page.locator('.comment-thread--focused')).toHaveCount(2);
    const description = page.getByLabel('Description', { exact: true });
    const second = 'Closeness of agreement to '.length;
    expect(await fieldSelection(description)).toEqual([second, second]);
  });

  test('a field whose value is not text has nothing to comment on', async ({ page, api }) => {
    api.files.set(GLOSSARY, { content: 'term: Accuracy\ndescription: 123\n' });
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');
    await expect(fieldButton(page, '/description')).toHaveAttribute('aria-disabled', 'true');
    await expect(fieldButton(page, '/term')).not.toHaveAttribute('aria-disabled', 'true');
  });

  test('unsaved changes in the form must be saved first', async ({ page, api }) => {
    await openWorkspace(page);
    await openFile(page, 'glossary', 'accuracy.yaml');
    await page.getByLabel('Term', { exact: true }).fill('Accuracy (metrology)');

    await selectInField(page, 'Description', 'agreement');
    await expect(fieldButton(page, '/description')).toHaveAttribute('aria-disabled', 'true');
    const button = selectionButton(page);
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveText('Save your changes to comment on selected text');
    await button.dispatchEvent('click');
    await expect(page.getByLabel('Comment', { exact: true })).toHaveCount(0);
    expect(api.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/threads'))).toEqual(
      [],
    );
  });
});

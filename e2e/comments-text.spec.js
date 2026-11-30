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
  field(page, pointer).getByRole('button', { name: 'Comment on the field' });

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

const createdSelection = (api) =>
  JSON.parse(api.requests.findLast((r) => r.method === 'POST' && r.path.endsWith('/threads')).body)
    .selection;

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
    expect(createdSelection(api)).toEqual({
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

  test('the shortcut and the toolbar comment on the selection', async ({ page, api }) => {
    await openWorkspace(page);
    await openRequirement(page);

    await selectInEditor(page, 'machine readable');
    await page.keyboard.press('ControlOrMeta+Alt+m');
    await expect(page.locator('.comment-quote')).toHaveText('machine readable');
    await page.getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('button', { name: /^Comments/ }).click();
    await page
      .locator('.v-overlay--active .v-list-item')
      .filter({ hasText: 'Comment on the selection' })
      .click();
    await sendComment(page, 'In which format?');
    const from = REQUIREMENT_TEXT.indexOf('machine readable');
    expect(createdSelection(api)).toMatchObject({ view: 'source', from, to: from + 16 });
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

  test('clicking the quote of a thread selects its text', async ({ page, api }) => {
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
    await expect
      .poll(() => page.evaluate(() => document.getSelection().toString()))
      .toBe('machine readable');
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
    await page.keyboard.press('ControlOrMeta+Alt+m');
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

  test('tells when the file changed since the text was selected', async ({ page, api }) => {
    api.selectionConflict =
      'The file has changed since it was loaded. Reload it and select the text again.';
    await openWorkspace(page);
    await openRequirement(page);

    await selectInEditor(page, 'machine readable');
    await commentButton(page).click();
    await sendComment(page, 'Which format?');
    await expect(page.getByText(api.selectionConflict ?? 'The file has changed')).toBeVisible();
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

    expect(createdSelection(api)).toEqual({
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

    expect(createdSelection(api)).toEqual({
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

  test('the marker of a field shows its thread and selects its text', async ({ page, api }) => {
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

    const description = page.getByLabel('Description', { exact: true });
    await expect(description).toBeFocused();
    expect(
      await description.evaluate((input) =>
        input.value.slice(input.selectionStart, input.selectionEnd),
      ),
    ).toBe('agreement');
  });

  test('the quote selects the text in its field', async ({ page, api }) => {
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
    expect(
      await description.evaluate((input) =>
        input.value.slice(input.selectionStart, input.selectionEnd),
      ),
    ).toBe('agreement');
  });

  test('text the form does not show is selected in the source', async ({ page, api }) => {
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

    await expect(page.locator('.cm-content')).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.getSelection().toString()))
      .toBe('Accuracy\ndescription');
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

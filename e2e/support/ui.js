import { expect } from '@playwright/test';

// Data that reached the page without being turned into text, e.g. an object as a select option
export const RAW_DATA = /\[object Object\]|\{"|"\}|\bundefined\b|\bNaN\b/;

// Links and sources built from missing data, e.g. https://github.com/owner/repo/tree/undefined
const RAW_URL = /\bundefined\b|\bnull\b|\[object Object\]/;

/** Fails if the text shown in the page, or in an open menu, or a link or source contains raw data. */
export async function expectNoRawData(page) {
  const text = await page.locator('body').innerText();
  expect(text, 'raw data shown in the page').not.toMatch(RAW_DATA);
  const urls = await page
    .locator('[href], [src]')
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('href') ?? element.getAttribute('src')),
    );
  expect(
    urls.filter((url) => RAW_URL.test(url)),
    'raw data in links',
  ).toEqual([]);
}

/** The texts of the options a select offers, read from its open menu. */
export async function optionTexts(page, select) {
  await select.click();
  const items = page.locator('.v-overlay--active .v-list-item');
  await expect(items.first()).toBeVisible();
  await expectNoRawData(page);
  const texts = (await items.allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim());
  await page.keyboard.press('Escape');
  await expect(items).toHaveCount(0);
  return texts;
}

/** Opens the menu of a select with the "Select multiple" switch. */
export async function openSelection(page, select) {
  // Not the field itself, as clicks on its chips don't open the menu
  await select.locator('.v-select__menu-icon').click();
  await expect(page.getByLabel('Select multiple')).toBeVisible();
}

/** Closes the open menu of a select, but not the dialog it may be in. */
export async function closeSelection(page) {
  await page.keyboard.press('Escape');
  await expect(page.locator('.v-select__content')).toHaveCount(0);
}

/** An item in the open menu of a select, listed as its ID with or without a title. */
export const selectionItem = (page, id) =>
  page.locator('.v-select__content .v-list-item').filter({ hasText: new RegExp(`^${id}(:|$)`) });

/** The selections sent to the server, in order; by default those saved for the first workspace. */
export const savedSelections = (api, method = 'PATCH', path = '/workspaces/ws-1') =>
  api.requests
    .filter((r) => r.method === method && r.path === path)
    .map((r) => JSON.parse(r.body).selection);

/** The labels of the form fields, in order. */
export async function fieldLabels(form) {
  await expect(form.locator('.v-field').first()).toBeVisible();
  // A filled field shows its label only in the floating copy, so read both regardless of visibility
  const labels = await form
    .locator('.v-field-label:not(.v-field-label--floating)')
    .allTextContents();
  return labels.map((label) => label.trim());
}

import { openRandomPick } from './helpers/random-pick';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { holdWrites, releaseWrites } from './helpers/idb';
const shows = [
  { id: 1, name: 'Quick Drama', genres: ['Drama'], runtime: 25 },
  { id: 2, name: 'Long Comedy', genres: ['Comedy'], runtime: 60 },
  { id: 3, name: 'Unknown Runtime', genres: ['Drama'], runtime: null },
].map((s) => ({
  ...s,
  summary: '<p>Public test data.</p>',
  rating: { average: 8 },
  image: null,
  premiered: '2020-01-01',
  status: 'Running',
}));
async function nav(page: Page, name: string) {
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', {
      name: name === 'My library' ? /^My library(?: \d+ titles?)?$/ : name,
      exact: true,
    })
    .click();
}
async function seed(page: Page) {
  for (const s of shows)
    await page.getByRole('button', { name: `Add ${s.name} to Watch later`, exact: true }).click();
  await nav(page, 'My library');
}
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json:
        path === '/shows'
          ? shows
          : { ...shows.find((s) => path === `/shows/${s.id}`), _embedded: { episodes: [] } },
    });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'View Quick Drama', exact: true })).toBeVisible();
  await seed(page);
});
test('smart picker respects time budgets, unknown runtime exclusion, no match, and keyboard dismissal', async ({
  page,
}, testInfo) => {
  await openRandomPick(page);
  const d = page.getByRole('dialog', { name: 'Random pick' });
  await d.getByText('Change preferences', { exact: true }).click();
  await d.getByLabel('Time available in minutes', { exact: true }).fill('30');
  await expect(d.getByRole('heading', { name: 'Quick Drama', exact: true })).toBeVisible();
  await expect(d).toContainText('About 25 minutes per episode');
  await page.screenshot({ path: testInfo.outputPath('smart-picker-desktop.png'), fullPage: true });
  await d.getByRole('group', { name: 'Pick categories', exact: true }).getByRole('checkbox', { name: 'Comedy', exact: true }).check();
  await expect(d).toContainText('No eligible titles match');
  await expect(d.getByRole('button', { name: 'Pick a title', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(d).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Random pick', exact: true })).toBeFocused();
});
test('saved smart views persist, rename and clear without changing title records', async ({
  page,
}, testInfo) => {
  await page.getByText('More filters', { exact: true }).click();
  await page.getByLabel('Maximum minutes', { exact: true }).fill('30');
  await page.getByLabel('Maximum minutes', { exact: true }).press('Tab');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Save this filter…', exact: true }).click();
  await page.getByLabel('Filter name', { exact: true }).fill('Short evenings');
  await page.getByRole('button', { name: 'Save filter', exact: true }).click();
  await expect(page.getByLabel('Saved filter', { exact: true })).not.toHaveValue('');
  await page.getByLabel('Filter name', { exact: true }).fill('Quick picks');
  await page.getByRole('button', { name: 'Update saved filter', exact: true }).click();
  await expect(
    page.getByLabel('Saved filter', { exact: true }).locator('option:checked'),
  ).toHaveText('Quick picks');
  await page.reload();
  await nav(page, 'My library');
  await page.getByText('More filters', { exact: true }).click();
  await page.getByLabel('Saved filter', { exact: true }).selectOption({ label: 'Quick picks' });
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('saved-view-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Clear all filters', exact: true }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(3);
});
test('bulk status preview supports cancel, committed undo and double-submit guard', async ({
  page,
}, testInfo) => {
  await page.getByRole('button', { name: 'Select titles', exact: true }).click();
  await page.getByRole('button', { name: 'Select 3 shown titles', exact: true }).click();
  await page.getByRole('button', { name: 'Change statuses', exact: true }).click();
  let d = page.getByRole('dialog', { name: 'Change selected watch statuses' });
  await d.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Change statuses', exact: true }).click();
  d = page.getByRole('dialog', { name: 'Change selected watch statuses' });
  await d.getByLabel('New watch status', { exact: true }).selectOption('on_hold');
  await page.screenshot({ path: testInfo.outputPath('bulk-preview-desktop.png'), fullPage: true });
  await holdWrites(page);
  await d.getByRole('button', { name: 'Apply status change', exact: true }).click();
  // Exercise the handler's repeat-activation guard while aria-disabled is true.
  await d.getByRole('button', { name: 'Saving…', exact: true }).dispatchEvent('click');
  await releaseWrites(page);
  await expect(d).not.toBeVisible();
  await expect(page.getByTestId('media-card').filter({ hasText: 'On hold' })).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo organization change', exact: true }).click();
  await expect(page.getByTestId('media-card').filter({ hasText: 'Plan to watch' })).toHaveCount(3);
});
test('bulk removal preserves library history and other records', async ({ page }, testInfo) => {
  await nav(page, 'Playlists');
  await page.locator('.playlist-card').filter({ hasText: 'Watch later' }).click();
  await page.getByRole('button', { name: 'Select titles', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select Quick Drama', exact: true }).check();
  await page.getByRole('button', { name: 'Remove from playlist', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Remove titles from a playlist' });
  await expect(d).toContainText('watch history stay in your library');
  await page.screenshot({ path: testInfo.outputPath('bulk-removal-preview.png'), fullPage: true });
  await d.getByRole('button', { name: 'Remove from this playlist', exact: true }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  await nav(page, 'My library');
  await expect(page.getByTestId('media-card')).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo organization change', exact: true }).click();
  await nav(page, 'Playlists');
  await page.locator('.playlist-card').filter({ hasText: 'Watch later' }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(3);
});
test('advanced filters and picker fit narrow layout without horizontal overflow', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 760, height: 844 });
  await page.getByText('More filters', { exact: true }).click();
  await expect(page.getByLabel('Maximum minutes', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await openRandomPick(page);
  const d = page.getByRole('dialog', { name: 'Random pick' });
  expect(await d.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('smart-picker-small-desktop.png'), fullPage: true });
  await d.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('saved view async focus and number drafts stay understandable', async ({ page }) => {
  await page.getByText('More filters', { exact: true }).click();
  const from = page.getByLabel('From year', { exact: true });
  await from.fill('202');
  await expect(from).toHaveValue('202');
  await expect(page.getByText(/Previous valid filters stay applied/)).toBeVisible();
  await expect(page.getByTestId('media-card')).toHaveCount(3);
  await from.fill('2020');
  await from.press('Tab');
  await page.getByLabel('Through year', { exact: true }).fill('2019');
  await expect(page.getByText(/first year must not be after/)).toBeVisible();
  await page.getByLabel('Through year', { exact: true }).fill('2021');
  await page.getByLabel('Through year', { exact: true }).press('Tab');
  await page.getByRole('button', { name: 'Save this filter…', exact: true }).click();
  await page.getByLabel('Filter name', { exact: true }).fill('Focus test');
  await holdWrites(page);
  const save = page.getByRole('button', { name: 'Save filter', exact: true });
  await save.focus();
  await page.keyboard.press('Enter');
  const pending = page.getByRole('button', { name: 'Saving…', exact: true });
  await expect(pending).toBeFocused();
  await releaseWrites(page);
  await expect(
    page.getByRole('button', { name: 'Update saved filter', exact: true }),
  ).toBeFocused();
  await page.getByRole('button', { name: 'Delete saved filter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save this filter…', exact: true })).toBeFocused();
});

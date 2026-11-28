import { openRandomPick } from './helpers/random-pick';
import { expect, test } from '@playwright/test';
import { holdWrites, releaseWrites } from './helpers/idb';

const shows = [
  { id: 1, name: 'Quick Drama', genres: ['Drama', 'Adventure', 'Fantasy', 'Magic', 'History', 'Music', 'Mystery', 'Crime', 'Family', 'Horror', 'Thriller', 'Action'], runtime: 25, type: 'Documentary' },
  { id: 2, name: 'Long Comedy', genres: ['Comedy'], runtime: 60 },
  { id: 3, name: 'Unknown Runtime', genres: ['Drama'], runtime: null },
].map((show) => ({
  ...show,
  summary: '<p>Picker fixture.</p>',
  rating: { average: 8 },
  image: null,
  premiered: '2020-01-01',
  status: 'Running',
}));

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
  for (const show of shows)
    await page
      .getByRole('button', { name: `Add ${show.name} to Watch later`, exact: true })
      .click();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: /^My library(?: \d+ titles?)?$/ })
    .click();
});

for (const width of [1440, 760]) {
  test(`picker starts with a contextual suggestion and visible primary actions at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await openRandomPick(page);
    const dialog = page.getByRole('dialog', { name: 'Random pick' });
    await expect(dialog.getByLabel('Pick from', { exact: true })).not.toBeVisible();
    await expect(dialog.getByRole('button', { name: 'View title', exact: true })).toBeInViewport();
    await expect(
      dialog.getByRole('button', { name: 'Another pick', exact: true }),
    ).toBeInViewport();
    const title = await dialog.locator('#pick-feedback h3').textContent();
    await dialog.getByRole('button', { name: 'Another pick', exact: true }).click();
    await expect(dialog.locator('#pick-feedback h3')).not.toHaveText(title!);
    const next = await dialog.locator('#pick-feedback h3').textContent();
    await page.screenshot({ path: testInfo.outputPath(`immediate-picker-${width}.png`) });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Random pick', exact: true })).toBeFocused();
    await openRandomPick(page);
    await expect(dialog.locator('#pick-feedback h3')).not.toHaveText(next!);
  });
}

test('disclosed preferences still exclude unknown runtimes and recover from no match or invalid time', async ({
  page,
}) => {
  await openRandomPick(page);
  const dialog = page.getByRole('dialog', { name: 'Random pick' });
  await dialog.getByText('Change preferences', { exact: true }).click();
  await dialog.getByLabel('Time available in minutes', { exact: true }).fill('30');
  await expect(dialog.locator('#pick-feedback h3')).toHaveText('Quick Drama');
  await dialog.getByRole('group', { name: 'Pick categories', exact: true }).getByRole('checkbox', { name: 'Comedy', exact: true }).check();
  await expect(dialog).toContainText('No eligible titles match');
  await expect(dialog.getByRole('button', { name: 'Pick a title', exact: true })).toBeDisabled();
  await expect(
    dialog.getByRole('button', { name: 'Browse more titles', exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Reset choices', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Another pick', exact: true })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'View title', exact: true })).toBeVisible();
  await dialog.getByLabel('Time available in minutes', { exact: true }).fill('0');
  await expect(dialog.getByLabel('Time available in minutes', { exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(dialog.getByRole('button', { name: 'Pick a title', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'View title', exact: true })).toHaveCount(0);
});

test('filter criteria precede optional naming and pending save retains focus and guards clearing', async ({
  page,
}, testInfo) => {
  await page.getByText('More filters', { exact: true }).click();
  await expect(page.getByLabel('Filter name', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete saved filter', exact: true })).toHaveCount(
    0,
  );
  await page.getByLabel('Maximum minutes', { exact: true }).fill('30');
  await page.getByLabel('Maximum minutes', { exact: true }).press('Tab');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Save this filter…', exact: true }).click();
  await expect(page.getByLabel('Filter name', { exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Cancel saving filter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save this filter…', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Save this filter…', exact: true }).click();
  await page.getByLabel('Filter name', { exact: true }).fill('Short evenings');
  await holdWrites(page);
  await page.getByRole('button', { name: 'Save filter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saving…', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Clear all filters', exact: true })).toBeDisabled();
  await releaseWrites(page);
  await expect(
    page.getByRole('button', { name: 'Update saved filter', exact: true }),
  ).toBeFocused();
  await expect(
    page.getByLabel('Saved filter', { exact: true }).locator('option:checked'),
  ).toHaveText('Short evenings');
  await page.screenshot({
    path: testInfo.outputPath('contextual-filter-management.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Delete saved filter', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save this filter…', exact: true })).toBeFocused();
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear all filters', exact: true }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(3);
});

test('provider show types stay distinct and filter both library and picker', async ({ page }) => {
  await page.getByText('More filters', { exact: true }).click();
  const category = page.getByRole('group', { name: 'Library categories', exact: true });
  await category.getByRole('button', { name: /^Show more categories/ }).click();
  await category.getByRole('checkbox', { name: 'Documentary · show type', exact: true }).check();
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await expect(page.getByTestId('media-card')).toContainText('Quick Drama');
  await openRandomPick(page);
  const dialog = page.getByRole('dialog', { name: 'Random pick' });
  await dialog.getByText('Change preferences', { exact: true }).click();
  await dialog.getByRole('group', { name: 'Pick categories', exact: true }).getByRole('button', { name: /^Show more categories/ }).click();
  await dialog.getByRole('group', { name: 'Pick categories', exact: true }).getByRole('checkbox', { name: 'Documentary · show type', exact: true }).check();
  await expect(dialog.locator('#pick-feedback h3')).toHaveText('Quick Drama');
  await dialog.getByLabel('Pick title type', { exact: true }).selectOption('movie');
  await expect(dialog).toContainText('No eligible titles match');
});

test('multiple library categories save and restore any/all choices and expanded selections', async ({ page }, testInfo) => {
  await page.getByText('More filters', { exact: true }).click();
  const categories = page.getByRole('group', { name: 'Library categories', exact: true });
  await categories.getByRole('checkbox', { name: 'Drama', exact: true }).check();
  await categories.getByRole('checkbox', { name: 'Comedy', exact: true }).check();
  await expect(page.getByTestId('media-card')).toHaveCount(3);
  await categories.getByLabel('Library categories matching', { exact: true }).selectOption('all');
  await expect(page.getByRole('heading', { name: 'Nothing matches these filters', exact: true })).toBeVisible();
  await categories.getByRole('checkbox', { name: 'Comedy', exact: true }).uncheck();
  await categories.getByRole('checkbox', { name: 'Adventure', exact: true }).check();
  await categories.getByRole('button', { name: /^Show more categories/ }).click();
  await categories.getByRole('checkbox', { name: 'Magic', exact: true }).check();
  await categories.getByRole('button', { name: 'Show fewer categories', exact: true }).click();
  await expect(categories.getByRole('checkbox', { name: 'Magic', exact: true })).toBeVisible();
  await expect(categories.getByRole('checkbox', { name: 'Magic', exact: true })).toBeChecked();
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await expect(page.getByTestId('media-card')).toContainText('Quick Drama');
  await page.getByRole('button', { name: 'Save this filter…', exact: true }).click();
  await page.getByLabel('Filter name', { exact: true }).fill('Three categories');
  await page.getByRole('button', { name: 'Save filter', exact: true }).click();
  await expect(page.getByLabel('Saved filter', { exact: true }).locator('option')).toContainText(['Current filters', 'Three categories']);
  await page.getByRole('button', { name: 'Clear all filters', exact: true }).click();
  await expect(categories.locator('input[type=checkbox]:checked')).toHaveCount(0);
  await page.getByLabel('Saved filter', { exact: true }).selectOption({ label: 'Three categories' });
  await expect(categories.locator('input[type=checkbox]:checked')).toHaveCount(3);
  await expect(categories.getByLabel('Library categories matching', { exact: true })).toHaveValue('all');
  await expect(categories.getByRole('checkbox', { name: 'Magic', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('library-multiple-categories.png') });
  await page.reload();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: /^My library/ }).click();
  await page.getByText('More filters', { exact: true }).click();
  await page.getByLabel('Saved filter', { exact: true }).selectOption({ label: 'Three categories' });
  await expect(categories.locator('input[type=checkbox]:checked')).toHaveCount(3);
  await expect(page.getByTestId('media-card')).toHaveCount(1);
});

test('picker combines categories with any/all and resets on source changes', async ({ page }, testInfo) => {
  await openRandomPick(page);
  const dialog = page.getByRole('dialog', { name: 'Random pick' });
  await dialog.getByText('Change preferences', { exact: true }).click();
  const categories = dialog.getByRole('group', { name: 'Pick categories', exact: true });
  await categories.getByRole('checkbox', { name: 'Drama', exact: true }).check();
  await categories.getByRole('checkbox', { name: 'Comedy', exact: true }).check();
  await expect(dialog.getByRole('button', { name: 'View title', exact: true })).toBeVisible();
  await categories.getByLabel('Pick categories matching', { exact: true }).selectOption('all');
  await expect(dialog).toContainText('No eligible titles match');
  await categories.getByRole('checkbox', { name: 'Comedy', exact: true }).uncheck();
  await categories.getByRole('checkbox', { name: 'Adventure', exact: true }).check();
  await expect(dialog.locator('#pick-feedback h3')).toHaveText('Quick Drama');
  await page.screenshot({ path: testInfo.outputPath('picker-multiple-categories.png') });
  await dialog.getByLabel('Pick from', { exact: true }).selectOption('catalog');
  await expect(categories.locator('input[type=checkbox]:checked')).toHaveCount(0);
  await expect(categories.getByLabel('Pick categories matching', { exact: true })).toHaveValue('any');
});

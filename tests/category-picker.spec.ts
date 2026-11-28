import { expect, test } from '@playwright/test';

const genres = ['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Science-Fiction', 'Mystery', 'Romance', 'Thriller', 'Anime', 'Family', 'Crime', 'Travel', 'Magic'];
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', route => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: Number(url.searchParams.get('page')) ? [] : [{
      id: 811, name: 'Many category fixture', genres, type: 'Scripted',
      image: null, summary: '', externals: {},
    }] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View Many category fixture', exact: true })).toBeVisible();
});

for (const width of [1440, 760]) test(`category checkboxes expand without losing selected choices at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  const picker = page.getByRole('group', { name: 'Catalog categories', exact: true });
  await expect(picker.getByText('Common categories', { exact: true })).toBeVisible();
  await expect(picker.getByRole('checkbox')).toHaveCount(10);
  const expand = picker.getByRole('button', { name: /^Show more categories/ });
  await expand.focus();
  await page.keyboard.press('Enter');
  const magic = picker.getByRole('checkbox', { name: 'Magic', exact: true });
  await expect(magic).toBeVisible();
  await magic.focus();
  await page.keyboard.press('Space');
  await expect(magic).toBeChecked();
  await picker.getByRole('checkbox', { name: 'Adventure', exact: true }).check();
  await picker.getByRole('checkbox', { name: 'Fantasy', exact: true }).check();
  await picker.getByRole('button', { name: 'Show fewer categories', exact: true }).click();
  await expect(magic).toBeVisible();
  await expect(magic).toBeChecked();
  await expect(picker.getByText('3 selected', { exact: true })).toBeVisible();
  await expect(picker.getByRole('checkbox')).toHaveCount(11);
  await expect(picker.getByRole('button', { name: /^Show more categories/ })).toBeFocused();
  await picker.getByRole('combobox', { name: 'Catalog categories matching', exact: true }).selectOption('all');
  await expect(picker.getByRole('combobox', { name: 'Catalog categories matching', exact: true })).toHaveValue('all');
  await picker.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath(`category-selection-${width}.png`), fullPage: false });
  await magic.focus();
  await page.keyboard.press('Space');
  await expect(magic).toHaveCount(0);
  await expect(picker.getByRole('button', { name: /^Show more categories/ })).toBeFocused();
  await picker.getByRole('button', { name: 'Clear categories', exact: true }).click();
  await expect(picker.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(picker.getByText('All categories', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

test('category selection has no ten-choice cap', async ({ page }) => {
  const picker = page.getByRole('group', { name: 'Catalog categories', exact: true });
  await picker.getByRole('button', { name: /^Show more categories/ }).click();
  for (const category of genres) await picker.getByRole('checkbox', { name: category, exact: true }).check();
  await expect(picker.getByRole('checkbox', { checked: true })).toHaveCount(genres.length);
  await expect(picker.getByText(`${genres.length} selected`, { exact: true })).toBeVisible();
  await picker.getByRole('button', { name: 'Show fewer categories', exact: true }).click();
  await expect(picker.getByRole('checkbox', { checked: true })).toHaveCount(genres.length);
  await page.getByRole('button', { name: /^Categories ·/ }).click();
  await expect(page.locator('.category-selected-chip')).toHaveCount(3);
  await page.getByRole('button', { name: '11 more selected', exact: true }).click();
  await expect(picker.getByRole('checkbox', { checked: true })).toHaveCount(genres.length);
});

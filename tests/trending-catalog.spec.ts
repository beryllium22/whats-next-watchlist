import { expect, test } from '@playwright/test';

test('weekly trending preserves feed order and is bounded; TVmaze does not pretend to support it', async ({ page, context }) => {
  const requested: string[] = [];
  await context.route('https://api.tvmaze.com/**', route => route.fulfill({ json: [] }));
  await context.route('https://api.themoviedb.org/**', route => {
    requested.push(route.request().url());
    return route.fulfill({ json: { results: [
      { id: 2, title: 'Zulu ranked first', media_type: 'movie', genre_ids: [14], popularity: 1, vote_average: 5 },
      { id: 1, title: 'Alpha ranked second', media_type: 'movie', genre_ids: [14], popularity: 999, vote_average: 9 },
    ], total_pages: 500 } });
  });
  await page.goto('/');
  await expect(page.getByLabel('Sort catalog', { exact: true }).locator('option[value="trending"]')).toHaveCount(0);
  await page.getByRole('group', { name: 'Catalog type', exact: true }).getByRole('button', { name: 'Movies', exact: true }).click();
  await page.getByRole('button', { name: 'Connect TMDB', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByPlaceholder('Paste your own Read Access Token').fill('fixture-session-token');
  await dialog.getByRole('button', { name: 'Connect TMDB', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByLabel('Sort catalog', { exact: true }).selectOption('trending');
  await expect(page.getByTestId('media-card').locator('.title-button')).toHaveText(['Zulu ranked first', 'Alpha ranked second']);
  await expect.poll(() => requested.some(url => url.includes('/trending/movie/week'))).toBe(true);
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByText('End of this week’s returned trending feed.', { exact: true })).toBeVisible();
  expect(requested.filter(url => url.includes('/trending/')).every(url => !new URL(url).searchParams.has('page'))).toBe(true);
  await page.getByLabel('Search catalog', { exact: true }).fill('Alpha');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await expect(page.getByTestId('media-card')).toContainText('Alpha ranked second');
  await page.locator('.catalog-options > summary').click();
  await expect(page.locator('.catalog-options')).toContainText('not the whole catalog');
  await page.getByRole('button', { name: 'Catalog connections & ratings', exact: true }).click();
  await dialog.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByLabel('Catalog source', { exact: true })).toHaveValue('tvmaze');
  await expect(page.getByLabel('Sort catalog', { exact: true })).toHaveValue('popular');
  await expect(page.getByLabel('Sort catalog', { exact: true }).locator('option[value="trending"]')).toHaveCount(0);
});

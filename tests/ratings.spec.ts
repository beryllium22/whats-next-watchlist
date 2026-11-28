import { expect, test } from '@playwright/test';
const show = {
  id: 1,
  name: 'Ratings Test',
  genres: [],
  rating: { average: 7 },
  externals: { imdb: 'tt1234567' },
  _embedded: { episodes: [] },
};
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: new URL(route.request().url()).pathname === '/shows' ? [show] : show,
    }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'View Ratings Test', exact: true }).click();
  await page.getByText('Ratings from other sources', { exact: true }).click();
});
test('ratings stay opt-in, preserve distinct scales, and key lasts only for the app session', async ({
  page,
  context,
}) => {
  let calls = 0;
  await context.route('https://www.omdbapi.com/**', (route) => {
    calls++;
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        Response: 'True',
        imdbID: 'tt1234567',
        imdbRating: '8.3',
        imdbVotes: '12,345',
        Metascore: '70',
        Ratings: [{ Source: 'Rotten Tomatoes', Value: '91%' }],
      },
    });
  });
  const panel = page.getByRole('region', { name: 'More ratings' });
  await expect(panel).toBeVisible();
  expect(calls).toBe(0);
  await panel.getByText('Optional OMDb ratings', { exact: true }).click();
  await panel.getByLabel('OMDb API key').fill('testkey123');
  expect(calls).toBe(0);
  await panel.getByRole('button', { name: 'Load ratings', exact: true }).click();
  await expect(panel.getByText('8.3 / 10', { exact: true })).toBeVisible();
  await expect(panel.getByText('91%', { exact: true })).toBeVisible();
  await expect(panel.getByText('70 / 100', { exact: true })).toBeVisible();
  await panel.screenshot({ path: 'test-results/ratings-comparison.png', mask: [panel.getByLabel('OMDb API key')] });
  expect(calls).toBe(1);
  expect(
    await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage })),
  ).not.toContain('testkey123');
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('button', { name: 'View Ratings Test', exact: true }).click();
  await page.getByText('Ratings from other sources', { exact: true }).click();
  await panel.getByText('Optional OMDb ratings', { exact: true }).click();
  await expect(panel.getByLabel('OMDb API key')).toHaveValue('testkey123');
  await expect(panel.getByText('8.3 / 10', { exact: true })).toHaveCount(0);
  expect(calls).toBe(1);
  await page.reload();
  await page.getByRole('button', { name: 'View Ratings Test', exact: true }).click();
  await page.getByText('Ratings from other sources', { exact: true }).click();
  await panel.getByText('Optional OMDb ratings', { exact: true }).click();
  await expect(panel.getByLabel('OMDb API key')).toHaveValue('');
  expect(calls).toBe(1);
});
test('forget cancels delayed results and mismatched titles are rejected', async ({
  page,
  context,
}) => {
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route('https://www.omdbapi.com/**', async (route) => {
    await delayed;
    await route
      .fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: { Response: 'True', imdbID: 'tt1234567', imdbRating: '8.3' },
      })
      .catch(() => {});
  });
  const panel = page.getByRole('region', { name: 'More ratings' });
  await panel.getByText('Optional OMDb ratings', { exact: true }).click();
  await panel.getByLabel('OMDb API key').fill('testkey123');
  await panel.getByRole('button', { name: 'Load ratings', exact: true }).click();
  await panel.getByRole('button', { name: 'Forget key and ratings', exact: true }).click();
  release();
  await expect(panel.getByLabel('OMDb API key')).toHaveValue('');
  await expect(panel.getByText('8.3 / 10', { exact: true })).toHaveCount(0);
  await context.unroute('https://www.omdbapi.com/**');
  await context.route('https://www.omdbapi.com/**', (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { Response: 'True', imdbID: 'tt7654321', imdbRating: '8.3' },
    }),
  );
  await panel.getByLabel('OMDb API key').fill('newkey123');
  await panel.getByRole('button', { name: 'Load ratings', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('different title');
  await expect(panel.getByText('8.3 / 10', { exact: true })).toHaveCount(0);
});

import { navigate } from './helpers/navigation';
import { expect, test } from '@playwright/test';

const shows = [1, 2].map((id) => ({ id, name: `Simple title ${id}`, genres: ['Drama'], type: 'Scripted', image: null, summary: '', externals: {} }));
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: url.pathname === '/shows' ? (Number(url.searchParams.get('page')) ? [] : shows) : url.pathname === '/search/shows' ? [] : { ...shows[0], _embedded: { episodes: [] } } });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'View Simple title 1', exact: true })).toBeVisible();
});

for (const width of [1440, 760]) test(`catalog-first watchlist destination and unrelated navigation at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.getByRole('button', { name: 'Add Simple title 1 to Watch later', exact: true }).click();
  await navigate(page, 'Playlists');
  await page.getByRole('button', { name: 'New playlist', exact: true }).click();
  await page.getByLabel('Playlist name', { exact: true }).fill('Weekend');
  await page.getByRole('dialog', { name: 'New playlist', exact: true }).getByRole('button', { name: 'Create playlist', exact: true }).click();
  await page.locator('.page-title').getByRole('button', { name: 'Add titles', exact: true }).click();
  await expect(page.getByText('Adding to', { exact: false })).toContainText('Weekend');
  await page.getByRole('button', { name: 'Add Simple title 1 to Weekend', exact: true }).click();
  await page.getByRole('button', { name: 'Add Simple title 2 to Weekend', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Manage playlists for Simple title 2', exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath(`destination-${width}.png`), fullPage: true });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Weekend', exact: true })).toBeVisible();
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  await page.locator('.page-title').getByRole('button', { name: 'Add titles', exact: true }).click();
  await navigate(page, 'My library');
  await navigate(page, 'Discover');
  await expect(page.getByText('Adding to', { exact: false })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

test('catalog controls stay simple, source remains reachable and empty library filters recover', async ({ page }) => {
  await expect(page.getByLabel('Search catalog', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Catalog source', { exact: true })).not.toBeVisible();
  await page.locator('.catalog-options > summary').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Catalog source', { exact: true })).toBeVisible();
  await expect(page.getByText(/kept only for this session/)).toBeVisible();
  await page.getByRole('button', { name: 'Add Simple title 1 to Watch later', exact: true }).click();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: /^My library/ }).click();
  await page.getByLabel('Search saved titles', { exact: true }).fill('missing');
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(page.getByLabel('Search saved titles', { exact: true })).toHaveValue('');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
});

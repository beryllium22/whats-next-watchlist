import { checkCategory } from './helpers/categories';
import { expect, test } from '@playwright/test';

const show = (id: number, genre: string, date = '2026-01-01') => ({
  id, name: `Story ${id}`, genres: [genre], premiered: date, rating: { average: 8 }, image: null,
});

test('genre browsing scans sparse pages, pauses without losing matches, and clears its scope', async ({ page, context }) => {
  let releaseSecond!: () => void;
  const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve; });
  const requested: number[] = [];
  await context.route('https://api.tvmaze.com/**', async (route) => {
    const url = new URL(route.request().url());
    const index = Number(url.searchParams.get('page'));
    requested.push(index);
    if (index === 1) await secondGate;
    if (index > 2) return route.fulfill({ status: 404 });
    await route.fulfill({ json: [show(index + 1, index === 2 ? 'Crime' : 'Drama')] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View Story 1', exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Catalog categories', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Select titles', exact: true }).click();
  await page.getByRole('button', { name: 'Select 1 shown title', exact: true }).click();
  await expect(page.getByText('1 selected', { exact: true })).toBeVisible();
  await checkCategory(page.getByRole('group', { name: 'Catalog categories', exact: true }), 'Crime');
  await expect(page.getByRole('button', { name: 'Cancel selection', exact: true })).toHaveCount(0);
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect.poll(() => requested.includes(1)).toBe(true);
  await page.getByRole('button', { name: 'Pause catalog loading', exact: true }).click();
  releaseSecond();
  await expect(page.getByText('Catalog loading paused.', { exact: true })).toBeVisible();
  await page.waitForTimeout(1700);
  expect(requested).not.toContain(2);
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await navigation.getByRole('button', { name: /^My library/ }).click();
  await navigation.getByRole('button', { name: /^Discover/ }).click();
  await page.getByRole('button', { name: /^Categories ·/ }).click();
  await expect(page.getByRole('group', { name: 'Catalog categories', exact: true }).getByRole('checkbox', { name: 'Crime', exact: true })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Resume catalog loading', exact: true })).toBeVisible();
  expect(requested).not.toContain(2);
  await expect(page.getByText('No matching categories in these results', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Resume catalog loading', exact: true }).click();
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'View Story 3', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View Story 1', exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('discover-genre-results.png') });
  await page.getByRole('group', { name: 'Catalog categories', exact: true }).getByRole('button', { name: 'Clear categories', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Catalog categories', exact: true }).getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View Story 1', exact: true })).toBeVisible();
});

test('full-date and natural-title ordering remain correct after later provider pages load', async ({ page, context }) => {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const index = Number(new URL(route.request().url()).searchParams.get('page'));
    return index > 1 ? route.fulfill({ status: 404 }) : route.fulfill({ json: index === 0
      ? [show(10, 'Drama', '2026-01-01')]
      : [show(2, 'Drama', '2026-12-01')] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  await page.getByRole('combobox', { name: 'Sort catalog' }).selectOption('newest');
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  await expect(page.getByTestId('media-card').first()).toContainText('Story 2');
  await page.getByRole('combobox', { name: 'Sort catalog' }).selectOption('title');
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  await expect(page.getByTestId('media-card').first()).toContainText('Story 2');
});

test('genre controls fit a narrow viewport and title search can recover from no genre matches', async ({ page, context }) => {
  await page.setViewportSize({ width: 760, height: 844 });
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/search/shows') return route.fulfill({ json: [{ score: 1, show: show(1, 'Drama') }] });
    return Number(url.searchParams.get('page')) > 0 ? route.fulfill({ status: 404 }) : route.fulfill({ json: [show(1, 'Drama')] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search catalog' }).fill('Story');
  await checkCategory(page.getByRole('group', { name: 'Catalog categories', exact: true }), 'Crime');
  await expect(page.getByText('No matching categories in these results', { exact: true })).toBeVisible();
  const genre = page.getByRole('group', { name: 'Catalog categories', exact: true });
  await genre.scrollIntoViewIfNeeded();
  const box = await genre.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(760);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(760);
  await page.screenshot({ path: test.info().outputPath('discover-genre-small-desktop.png') });
  await page.getByRole('button', { name: 'Show all categories', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View Story 1', exact: true })).toBeVisible();
});

test('provider show types are searchable without treating every animation as anime', async ({ page, context }) => {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const pageIndex = Number(new URL(route.request().url()).searchParams.get('page'));
    return route.fulfill({ json: pageIndex ? [] : [
      { ...show(51, 'Drama'), type: 'Documentary' },
      { ...show(52, 'Comedy'), type: 'Animation', language: 'Japanese' },
      { ...show(53, 'Anime'), type: 'Animation' },
    ] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  const categories = page.getByRole('group', { name: 'Catalog categories', exact: true });
  await checkCategory(categories, 'Documentary · show type');
  await expect(page.getByRole('button', { name: 'View Story 51', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View Story 52', exact: true })).toHaveCount(0);
  await page.getByRole('group', { name: 'Catalog type', exact: true }).getByRole('button', { name: 'Anime', exact: true }).click();
  await expect(categories.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View Story 53', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View Story 52', exact: true })).toHaveCount(0);
});

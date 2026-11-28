import { settingsCategory } from './helpers/settings';
import { checkCategory } from './helpers/categories';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const shows = Array.from({ length: 60 }, (_, i) => ({
  id: i + 1,
  name: `Browse title ${String(i + 1).padStart(2, '0')}`,
  genres: ['Anime'],
  premiered: '2020-01-01',
  rating: { average: 8 },
  image: null,
}));
const nav = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: new RegExp(`^${name}`) });
async function reveal(page: Page, count: number) {
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('media-card')).toHaveCount(count);
}

test('automatic browsing preserves cards, position and focus through details and view changes', async ({
  context,
  page,
}) => {
  let indexRequests = 0;
  let totalIndexRequests = 0;
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/shows') {
      totalIndexRequests++;
      if (Number(url.searchParams.get('page')) === 0) indexRequests++;
      return Number(url.searchParams.get('page')) > 0
        ? route.fulfill({ status: 404 })
        : route.fulfill({ json: shows });
    }
    const id = Number(url.pathname.split('/')[2]);
    return route.fulfill({ json: { ...shows[id - 1], _embedded: { episodes: [] } } });
  });
  await page.goto('/');
  await expect(page.getByTestId('media-card')).toHaveCount(24);
  await expect(
    page.getByRole('button', { name: /^(Show more|Browse next catalog page)$/ }),
  ).toHaveCount(0);
  const oldCard = page.getByRole('button', { name: 'View Browse title 21', exact: true });
  // Focus without scrolling: locator.focus() can itself trigger near-end loading
  // before the explicit scroll below, legitimately revealing two batches.
  await oldCard.evaluate((element) => element.focus({ preventScroll: true }));
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  const oldTop = await oldCard.evaluate((element) => element.getBoundingClientRect().top);
  await expect.poll(() => page.getByTestId('media-card').count()).toBeGreaterThanOrEqual(48);
  expect(await page.getByTestId('media-card').count()).toBeLessThanOrEqual(shows.length);
  await expect(oldCard).toBeFocused();
  expect(
    Math.abs((await oldCard.evaluate((element) => element.getBoundingClientRect().top)) - oldTop),
  ).toBeLessThan(4);
  const poster = page.getByRole('button', { name: 'View Browse title 30', exact: true });
  await poster.scrollIntoViewIfNeeded();
  await poster.click();
  const top = await page.evaluate(() => window.scrollY);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
  await page.mouse.wheel(0, 500);
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(poster).toBeFocused();
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - top)).toBeLessThan(4);
  const retainedCount = await page.getByTestId('media-card').count();
  await nav(page, 'My library').click();
  await nav(page, 'Discover').click();
  // Returning near the sentinel may preload more; it must never lose cards.
  await expect
    .poll(() => page.getByTestId('media-card').count())
    .toBeGreaterThanOrEqual(retainedCount);
  expect(await page.getByTestId('media-card').count()).toBeLessThanOrEqual(shows.length);
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - top)).toBeLessThan(4);
  expect(indexRequests).toBe(1);
  expect(totalIndexRequests).toBeLessThanOrEqual(2);
  await page.getByRole('button', { name: 'Back to catalog filters', exact: true }).click();
  await expect(page.getByRole('searchbox', { name: 'Search catalog' })).toBeFocused();
  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto');
});

test('TV and anime filters retain their results and automatic reveals use the cached page', async ({
  context,
  page,
}) => {
  let indexRequests = 0;
  let totalIndexRequests = 0;
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/shows') {
      totalIndexRequests++;
      if (Number(url.searchParams.get('page')) === 0) indexRequests++;
      if (Number(url.searchParams.get('page')) > 0) return route.fulfill({ status: 404 });
    }
    return route.fulfill({ json: shows });
  });
  await page.goto('/');
  await expect(page.getByTestId('media-card')).toHaveCount(24);
  await page.getByRole('button', { name: 'Anime', exact: true }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(24);
  await reveal(page, 48);
  const retainedCount = await page.getByTestId('media-card').count();
  await nav(page, 'My library').click();
  await nav(page, 'Discover').click();
  await expect(page.getByRole('button', { name: 'Anime', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect
    .poll(() => page.getByTestId('media-card').count())
    .toBeGreaterThanOrEqual(retainedCount);
  expect(indexRequests).toBe(1);
  expect(totalIndexRequests).toBeLessThanOrEqual(2);
});

test('automatic movie paging failures keep previous cards and only retry explicitly', async ({
  context,
  page,
}) => {
  await page.clock.install();
  let pageTwoRequests = 0;
  await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ status: 404 }));
  await context.route('https://api.themoviedb.org/**', (route) => {
    const url = new URL(route.request().url());
    const second = url.searchParams.get('page') === '2';
    if (second && ++pageTwoRequests === 1)
      return route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, json: {} });
    return route.fulfill({
      json: {
        page: second ? 2 : 1,
        total_pages: 2,
        results: Array.from({ length: 20 }, (_, i) => ({
          id: (second ? 20 : 0) + i + 1,
          title: `Movie ${(second ? 20 : 0) + i + 1}`,
          release_date: '2020-01-01',
          genre_ids: [],
          vote_average: 8,
          vote_count: 100,
        })),
      },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(settings, 'Catalogs & ratings');
  await settings.getByLabel('TMDB API Read Access Token', { exact: false }).fill('test-token');
  await settings.getByRole('button', { name: 'Connect TMDB', exact: true }).click();
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Movies', exact: true }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(20);
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByRole('alert')).toContainText('Could not load the catalog');
  await expect(page.getByTestId('media-card')).toHaveCount(20);
  await page.waitForTimeout(1200);
  expect(pageTwoRequests).toBe(1);
  // Cross-origin Retry-After may not be exposed, so retain the real 10-second
  // fallback cooldown rather than bypassing provider throttling.
  await page.clock.fastForward(10_000);
  expect(pageTwoRequests).toBe(1);
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(40);
  expect(pageTwoRequests).toBe(2);
  await expect(page.getByText('You’ve reached the end of these results.')).toBeVisible();
});

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 760, height: 844 },
]) {
  test(`earlier-sorting automatic pages retain the current card and never steal focus at ${viewport.width}px`, async ({
    context,
    page,
  }) => {
    await page.setViewportSize(viewport);
    let releaseSecond: (() => void) | undefined;
    let releaseEnd: (() => void) | undefined;
    await context.route('https://api.tvmaze.com/**', async (route) => {
      const providerPage = Number(new URL(route.request().url()).searchParams.get('page'));
      if (providerPage > 1) {
        await new Promise<void>((resolve) => {
          releaseEnd = resolve;
        });
        return route.fulfill({ status: 404 });
      }
      const second = providerPage === 1;
      if (second)
        await new Promise<void>((resolve) => {
          releaseSecond = resolve;
        });
      return route.fulfill({
        json: Array.from({ length: 30 }, (_, i) => ({
          id: (second ? 100 : 0) + i + 1,
          name: `${second ? 'A' : 'Z'} title ${String(i + 1).padStart(2, '0')}`,
          genres: [],
          rating: { average: 8 },
        })),
      });
    });
    await page.goto('/');
    await page.getByRole('combobox', { name: 'Sort catalog' }).selectOption('title');
    await expect(page.getByTestId('media-card')).toHaveCount(24);
    await reveal(page, 30);
    const anchor = page.getByRole('button', { name: 'View Z title 30', exact: true });
    await anchor.focus();
    await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
    await expect.poll(() => Boolean(releaseSecond)).toBe(true);
    const before = await anchor.evaluate((element) => element.getBoundingClientRect().top);
    const waitingTop = await page.evaluate(() => window.scrollY);
    await expect(page.getByText('Loading more titles…', { exact: true })).toBeVisible();
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - waitingTop)).toBeLessThan(4);
    releaseSecond!();
    await expect(page.getByRole('button', { name: 'View A title 01', exact: true })).toBeAttached();
    await expect(anchor).toBeFocused();
    await expect(anchor).toBeAttached();
    const after = await anchor.evaluate((element) => element.getBoundingClientRect().top);
    expect(Math.abs(after - before)).toBeLessThan(4);
    // The terminal provider response must not shrink the paging row and clamp
    // the scroll position after the sorted insertion has already settled.
    await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
    await expect.poll(() => Boolean(releaseEnd)).toBe(true);
    await expect(page.getByText('Loading more titles…', { exact: true })).toBeVisible();
    const endBefore = await anchor.evaluate((element) => element.getBoundingClientRect().top);
    const footerBefore = await page
      .getByTestId('catalog-sentinel')
      .evaluate((element) => element.getBoundingClientRect().height);
    releaseEnd!();
    await expect(page.getByText('You’ve reached the end of these results.')).toBeVisible();
    await expect(anchor).toBeFocused();
    const endAfter = await anchor.evaluate((element) => element.getBoundingClientRect().top);
    const footerAfter = await page
      .getByTestId('catalog-sentinel')
      .evaluate((element) => element.getBoundingClientRect().height);
    expect(Math.abs(footerAfter - footerBefore)).toBeLessThan(1);
    expect(Math.abs(endAfter - endBefore)).toBeLessThan(4);
    await page.screenshot({
      path: test.info().outputPath(`catalog-end-${viewport.width}.png`),
      fullPage: true,
    });
  });
}

test('new searches ignore a late response and retain the current query on return', async ({
  context,
  page,
}) => {
  let releaseOld: (() => void) | undefined;
  let oldStarted = false;
  let newRequests = 0;
  await context.route('https://api.tvmaze.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/search/shows') return route.fulfill({ json: shows });
    const query = url.searchParams.get('q');
    if (query === 'old') {
      oldStarted = true;
      await new Promise<void>((resolve) => {
        releaseOld = resolve;
      });
    } else if (query === 'new') newRequests++;
    await route
      .fulfill({ json: [{ score: 1, show: { ...shows[0], name: `${query} result` } }] })
      .catch(() => {});
  });
  await page.goto('/');
  const search = page.getByRole('searchbox', { name: 'Search catalog' });
  await search.fill('old');
  await expect.poll(() => oldStarted).toBe(true);
  await search.fill('new');
  await expect(page.getByRole('button', { name: 'View new result', exact: true })).toBeVisible();
  releaseOld?.();
  await expect(page.getByRole('button', { name: 'View old result', exact: true })).toHaveCount(0);
  await nav(page, 'My library').click();
  await nav(page, 'Discover').click();
  await expect(search).toHaveValue('new');
  await expect(page.getByRole('button', { name: 'View new result', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^(Show more|Browse next catalog page)$/ }),
  ).toHaveCount(0);
  expect(newRequests).toBe(1);
});

test('long browsing crosses the old 1,000-title boundary without a button or duplicate cards', async ({
  context,
  page,
}) => {
  test.setTimeout(60_000);
  const requestedPages: number[] = [];
  await context.route('https://api.tvmaze.com/**', (route) => {
    const providerPage = Number(new URL(route.request().url()).searchParams.get('page'));
    requestedPages.push(providerPage);
    return providerPage >= 5
      ? route.fulfill({ status: 404 })
      : route.fulfill({
          json: Array.from({ length: providerPage === 4 ? 5 : 250 }, (_, i) => ({
            id: providerPage * 250 + i + 1,
            name: `Large catalog title ${providerPage * 250 + i + 1}`,
            genres: [],
            rating: { average: 8 },
          })),
        });
  });
  await page.goto('/');
  await expect(page.getByTestId('media-card')).toHaveCount(24);
  // Real TVmaze pages contain at most 250 titles. Continue across five pages,
  // including the old 1,000 boundary, rather than an oversized single fixture.
  while (true) {
    const before = await page.getByTestId('media-card').count();
    if (before >= 1005) break;
    await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
    // Wait in the browser: repeated cross-process selector counts become costly
    // near 1,000 cards. Keep the same real scrolling and 60-second test budget.
    await page.waitForFunction(count => document.querySelectorAll('[data-testid="media-card"]').length > count, before);
  }
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByText('You’ve reached the end of these results.')).toBeVisible();
  expect(requestedPages).toEqual([0, 1, 2, 3, 4, 5]);
  expect(
    await page
      .getByTestId('media-card')
      .evaluateAll(
        (cards) => new Set(cards.map((card) => card.getAttribute('data-media-id'))).size,
      ),
  ).toBe(1005);
  await expect(
    page.getByRole('button', { name: /^(Show more|Browse next catalog page)$/ }),
  ).toHaveCount(0);
});

test('empty anime pages continue automatically and stop at real source exhaustion', async ({
  context,
  page,
}) => {
  let highestPage = -1;
  await context.route('https://api.tvmaze.com/**', (route) => {
    const n = Number(new URL(route.request().url()).searchParams.get('page'));
    highestPage = Math.max(highestPage, n);
    return n > 5
      ? route.fulfill({ status: 404 })
      : route.fulfill({ json: n === 5 ? [shows[0]] : [] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Anime', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View Browse title 01', exact: true })).toBeVisible(
    { timeout: 15_000 },
  );
  await expect(page.getByText('You’ve reached the end of these results.')).toBeVisible({
    timeout: 15_000,
  });
  expect(highestPage).toBe(6);
  await expect(page.getByText('No matches this time', { exact: true })).toHaveCount(0);
});

test('a repeated provider page stops auto-loading and explicit retry fetches fresh data', async ({
  context,
  page,
}) => {
  let repeatedPageRequests = 0;
  let recover = false;
  await context.route('https://api.tvmaze.com/**', (route) => {
    const providerPage = Number(new URL(route.request().url()).searchParams.get('page'));
    if (providerPage > 1) return route.fulfill({ status: 404 });
    if (providerPage === 1) repeatedPageRequests++;
    return route.fulfill({
      json: providerPage === 1 && recover ? shows.slice(2, 4) : shows.slice(0, 2),
    });
  });
  await page.goto('/');
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByRole('alert')).toContainText('repeated the previous titles');
  await page.waitForTimeout(1000);
  expect(repeatedPageRequests).toBe(1);
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  recover = true;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(4);
  expect(repeatedPageRequests).toBe(2);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'View Browse title 03', exact: true }),
  ).toBeVisible();
});


test('category metadata updates keep focused cards when provider-ordered results gain earlier matches', async ({ context, page }) => {
  let releaseSecond: (() => void) | undefined;
  const initial = Array.from({ length: 60 }, (_, i) => ({
    id: i + 1,
    name: `Filtered title ${String(i + 1).padStart(2, '0')}`,
    genres: [i < 30 ? 'Comedy' : 'Drama'],
    rating: { average: 8 },
  }));
  await context.route('https://api.tvmaze.com/**', async route => {
    const providerPage = Number(new URL(route.request().url()).searchParams.get('page'));
    if (providerPage > 1) return route.fulfill({ status: 404 });
    if (!providerPage) return route.fulfill({ json: initial });
    await new Promise<void>(resolve => { releaseSecond = resolve; });
    // Updated records keep their original provider positions. Newly matching
    // categories can therefore insert before the focused card without sorting.
    return route.fulfill({ json: [
      ...initial.slice(0, 30).map(show => ({ ...show, genres: ['Drama'] })),
      { id: 61, name: 'One new title', genres: ['Drama'], rating: { average: 8 } },
    ] });
  });
  await page.goto('/');
  await expect(page.getByTestId('media-card')).toHaveCount(24);
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  await checkCategory(page.getByRole('group', { name: 'Catalog categories', exact: true }), 'Drama');
  await page.getByRole('button', { name: /^Categories ·/ }).click();
  await expect(page.getByRole('combobox', { name: 'Sort catalog' })).toHaveValue('popular');
  await expect(page.getByTestId('media-card')).toHaveCount(24);
  await reveal(page, 30);
  const focused = page.getByRole('button', { name: 'View Filtered title 60', exact: true });
  await focused.focus();
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect.poll(() => Boolean(releaseSecond)).toBe(true);
  const before = await focused.evaluate(element => element.getBoundingClientRect().top);
  releaseSecond!();
  await expect(page.getByRole('button', { name: 'View Filtered title 01', exact: true })).toBeAttached();
  await expect(focused).toBeFocused();
  await expect(focused).toBeAttached();
  expect(Math.abs((await focused.evaluate(element => element.getBoundingClientRect().top)) - before)).toBeLessThan(4);
  expect(await page.getByTestId('media-card').count()).toBeGreaterThanOrEqual(60);
});

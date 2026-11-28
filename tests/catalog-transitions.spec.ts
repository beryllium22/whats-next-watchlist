import { expect, test } from '@playwright/test';
import { settingsCategory } from './helpers/settings';

const tvmazeShow = (id: number, name: string) => ({
  id,
  name,
  genres: ['Drama', 'Anime'],
  language: 'Japanese',
  type: 'Animation',
  premiered: '2020-01-01',
});

test('a new search hides old results and actions through debounce and the new request', async ({
  context,
  page,
}) => {
  const start = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 60_000));
  let requestStarted!: () => void;
  let releaseResponse!: () => void;
  const started = new Promise<void>((resolve) => { requestStarted = resolve; });
  const responseReady = new Promise<void>((resolve) => { releaseResponse = resolve; });
  await context.route('https://api.tvmaze.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/search/shows' && url.searchParams.get('q') === 'New search') {
      requestStarted();
      await responseReady;
      return route.fulfill({ json: [{ show: tvmazeShow(2, 'New search result') }] });
    }
    if (url.pathname === '/shows' && url.searchParams.get('page') === '0')
      return route.fulfill({ json: [tvmazeShow(1, 'Before search')] });
    return route.fulfill({ status: 404 });
  });

  try {
    await page.goto('/');
    const search = page.getByRole('searchbox', { name: 'Search catalog' });
    const grid = page.getByRole('group', { name: 'Catalog titles' });
    const oldView = page.getByRole('button', { name: 'View Before search', exact: true });
    const oldAdd = page.getByRole('button', { name: 'Add Before search to Watch later', exact: true });
    const pending = page.getByRole('status').filter({ hasText: 'Updating catalog results' });
    await expect(oldView).toBeVisible();
    await expect(oldAdd).toBeVisible();

    await search.fill('New search');
    await expect(pending).toBeVisible();
    await expect(grid).toHaveAttribute('aria-busy', 'true');
    await expect(oldView).toHaveCount(0);
    await expect(oldAdd).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Select titles', exact: true })).toHaveCount(0);

    await page.clock.runFor(300);
    await started;
    await expect(pending).toBeVisible();
    await expect(oldView).toHaveCount(0);
    await expect(oldAdd).toHaveCount(0);
    releaseResponse();

    await expect(page.getByRole('button', { name: 'View New search result', exact: true })).toBeVisible();
    await expect(oldView).toHaveCount(0);
    await expect(pending).toHaveCount(0);
    await expect(grid).toHaveAttribute('aria-busy', 'false');
    await expect(search).toBeFocused();
  } finally {
    releaseResponse();
  }
});

test('same-scope pagination keeps already loaded title actions available', async ({ context, page }) => {
  let requestStarted!: () => void;
  let releaseResponse!: () => void;
  const started = new Promise<void>((resolve) => { requestStarted = resolve; });
  const responseReady = new Promise<void>((resolve) => { releaseResponse = resolve; });
  await context.route('https://api.tvmaze.com/**', async (route) => {
    const url = new URL(route.request().url());
    const pageNumber = url.searchParams.get('page');
    if (url.pathname === '/shows' && pageNumber === '0') {
      return route.fulfill({
        json: Array.from({ length: 24 }, (_, i) => tvmazeShow(i + 1, `First page title ${i + 1}`)),
      });
    }
    if (url.pathname === '/shows' && pageNumber === '1') {
      requestStarted();
      await responseReady;
      return route.fulfill({ json: [tvmazeShow(25, 'Second page title')] });
    }
    return route.fulfill({ status: 404 });
  });

  try {
    await page.goto('/');
    await expect(page.getByTestId('media-card')).toHaveCount(24);
    const sentinel = page.getByTestId('catalog-sentinel');
    await sentinel.scrollIntoViewIfNeeded();
    await started;
    await expect(sentinel).toContainText('Loading more titles');
    await expect(page.getByRole('button', { name: 'View First page title 1', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Add First page title 1 to Watch later', exact: true })).toBeEnabled();
    await expect(page.getByText('Updating catalog results…', { exact: true })).toHaveCount(0);
    releaseResponse();
    await expect(page.getByRole('button', { name: 'View Second page title', exact: true })).toBeVisible();
  } finally {
    releaseResponse();
  }
});

test('movie setup offers TVmaze recovery and series or anime can leave setup directly', async ({
  context,
  page,
}) => {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    return url.pathname === '/shows' && url.searchParams.get('page') === '0'
      ? route.fulfill({ json: [tvmazeShow(1, 'TVmaze fixture title')] })
      : route.fulfill({ status: 404 });
  });
  await page.goto('/');
  const search = page.getByRole('searchbox', { name: 'Search catalog' });
  const movie = page.getByRole('button', { name: 'Movies', exact: true });
  const connect = page.getByRole('button', { name: 'Connect TMDB', exact: true });
  const fixture = page.getByRole('button', { name: 'View TVmaze fixture title', exact: true });
  const sort = page.getByRole('combobox', { name: 'Sort catalog' });
  await expect(fixture).toBeVisible();

  await movie.click();
  await expect(connect).toBeVisible();
  await sort.selectOption('trending');
  await page.getByRole('button', { name: 'Browse TVmaze instead', exact: true }).click();
  await expect(search).toBeFocused();
  await expect(sort).toHaveValue('popular');
  await expect(connect).toHaveCount(0);
  await expect(fixture).toBeVisible();

  for (const name of ['Series', 'Anime']) {
    await movie.click();
    await expect(connect).toBeVisible();
    const type = page.getByRole('button', { name, exact: true });
    await type.click();
    await expect(type).toHaveAttribute('aria-pressed', 'true');
    await expect(connect).toHaveCount(0);
    await expect(fixture).toBeVisible();
  }
});

test('switching catalog type keeps a deliberately connected TMDB source and sort', async ({
  context,
  page,
}) => {
  await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ status: 404 }));
  await context.route('https://api.themoviedb.org/**', (route) => {
    const url = new URL(route.request().url());
    const isMovie = url.pathname.endsWith('/movie');
    return route.fulfill({
      json: {
        page: 1,
        total_pages: 1,
        results: [isMovie
          ? { id: 8, title: 'TMDB fixture movie', release_date: '2020-01-01' }
          : { id: 9, name: 'TMDB fixture series', first_air_date: '2020-01-01' }],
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
  await expect(page.getByRole('button', { name: 'View TMDB fixture movie', exact: true })).toBeVisible();
  const sort = page.getByRole('combobox', { name: 'Sort catalog' });
  await sort.selectOption('rating');
  await page.getByRole('button', { name: 'Series', exact: true }).click();
  await expect(page.getByRole('button', { name: 'View TMDB fixture series', exact: true })).toBeVisible();
  await expect(sort).toHaveValue('rating');
  await expect(page.getByText('Options · TMDB', { exact: true })).toBeVisible();
});

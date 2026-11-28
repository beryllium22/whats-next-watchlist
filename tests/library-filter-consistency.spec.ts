import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { initialState, reduceLibrary } from '../src/core/model';
import { defaultSmartCriteria } from '../src/core/organization';
import type { LibraryState, Media } from '../src/core/types';
import { navigate } from './helpers/navigation';

const titles = ['Zebra Drama', 'Alpha Drama', 'Middle Comedy'];
const recentOrder = ['Middle Comedy', 'Alpha Drama', 'Zebra Drama'];
const titleOrder = ['Alpha Drama', 'Middle Comedy', 'Zebra Drama'];

function fixture(): LibraryState {
  let state = initialState();
  titles.forEach((title, index) => {
    const media: Media = {
      id: `custom:filter-${index}`,
      provider: 'custom',
      providerId: `filter-${index}`,
      kind: 'tv',
      title,
      description: 'Library filter regression fixture.',
      genres: [index === 2 ? 'Comedy' : 'Drama'],
      runtimeMinutes: index === 0 ? 25 : 50,
      year: 2020,
      rating: index === 0 ? 9 : index === 1 ? 7 : 8,
    };
    const now = `2026-01-0${index + 1}T12:00:00.000Z`;
    state = reduceLibrary(state, { type: 'addMedia', media, playlistId: 'watch-later' }, now);
    state = reduceLibrary(
      state,
      {
        type: 'setProgress',
        mediaId: media.id,
        patch: { status: index === 1 ? 'planned' : 'watching', episodesWatched: index },
      },
      now,
    );
  });
  state.settings = { ...state.settings, soundEnabled: false, celebrationsEnabled: false };
  // Persisted case collisions and manual-sort criteria from older libraries remain valid.
  state.savedFilters = [
    {
      id: 'filter:watching',
      name: 'Evenings',
      criteria: { ...defaultSmartCriteria(), status: 'watching', sort: 'title', genre: 'Drama' },
    },
    {
      id: 'filter:planned',
      name: 'evenings',
      criteria: { ...defaultSmartCriteria(), status: 'planned', sort: 'rating' },
    },
    {
      id: 'filter:manual',
      name: 'Playlist order',
      criteria: { ...defaultSmartCriteria(), sort: 'manual' },
    },
  ];
  return state;
}

async function persisted(page: Page): Promise<LibraryState> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('whats-next-library', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const read = db.transaction('library').objectStore('library').get('current');
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            resolve(read.result);
            db.close();
          };
        };
      }),
  );
}

async function expectTitles(page: Page, expected: string[]) {
  await expect(page.getByTestId('media-card').locator('.title-button')).toHaveText(expected);
}

async function openFilters(page: Page) {
  await page.getByText('More filters', { exact: true }).click();
}

test.beforeEach(async ({ page, context }) => {
  await context.route('https://api.tvmaze.com/**', (route) =>
    route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: [] }),
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Browse catalog', exact: true })).toBeVisible();
  await page.evaluate(
    (state) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('whats-next-library', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('library', 'readwrite');
          tx.objectStore('library').put(state, 'current');
          tx.onerror = () => reject(tx.error);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    fixture(),
  );
  await page.reload();
  await navigate(page, 'My library');
  await expectTitles(page, recentOrder);
  await openFilters(page);
});

test('direct status and sort survive unrelated edits, saved-view replacement and clear', async ({
  page,
}) => {
  const before = await persisted(page);
  const status = page.getByLabel('Filter watch status', { exact: true });
  const sort = page.getByLabel('Sort saved titles', { exact: true });
  const saved = page.getByLabel('Saved filter', { exact: true });
  await saved.selectOption('filter:watching');
  await expect(page.getByRole('group', { name: 'Library categories', exact: true }).getByRole('checkbox', { name: 'Drama', exact: true })).toBeChecked();
  await expectTitles(page, ['Zebra Drama']);
  await status.selectOption('all');
  await sort.selectOption('rating');
  await page.getByRole('group', { name: 'Library categories', exact: true }).getByRole('checkbox', { name: 'Drama', exact: true }).uncheck();
  await expectTitles(page, ['Zebra Drama', 'Middle Comedy', 'Alpha Drama']);
  await expect(status).toHaveValue('all');
  await expect(sort).toHaveValue('rating');
  await page.getByLabel('Filter name', { exact: true }).fill('Evenings');
  await page.getByRole('button', { name: 'Update saved filter', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Update saved filter', exact: true }),
  ).toBeEnabled();
  await saved.selectOption('filter:planned');
  await expectTitles(page, ['Alpha Drama']);
  await saved.selectOption('filter:watching');
  await expectTitles(page, ['Zebra Drama', 'Middle Comedy', 'Alpha Drama']);
  await page.getByRole('button', { name: 'Clear all filters', exact: true }).click();
  await expect(status).toHaveValue('all');
  await expect(sort).toHaveValue('recent');
  await expect(saved).toHaveValue('');
  await expectTitles(page, recentOrder);
  await page.getByRole('group', { name: 'Library categories', exact: true }).getByRole('checkbox', { name: 'Drama', exact: true }).check();
  await expectTitles(page, ['Alpha Drama', 'Zebra Drama']);
  await expect(status).toHaveValue('all');
  await expect(sort).toHaveValue('recent');
  const after = await persisted(page);
  expect(after.savedFilters?.find((filter) => filter.id === 'filter:watching')?.criteria).toEqual({
    ...defaultSmartCriteria(),
    sort: 'rating',
    categories: [],
  });
  expect(after.savedFilters?.find((filter) => filter.id === 'filter:planned')).toEqual(
    before.savedFilters?.[1],
  );
  for (const key of ['media', 'progress', 'playlists', 'history', 'episodeTracking'] as const)
    expect(after[key]).toEqual(before[key]);
});

test('navigation retains nonmanual sort while resetting status and extra criteria', async ({
  page,
}) => {
  const before = await persisted(page);
  const status = page.getByLabel('Filter watch status', { exact: true });
  const sort = page.getByLabel('Sort saved titles', { exact: true });
  await page.getByLabel('Saved filter', { exact: true }).selectOption('filter:watching');
  await expectTitles(page, ['Zebra Drama']);
  await navigate(page, 'Playlists');
  await navigate(page, 'My library');
  await expect(status).toHaveValue('all');
  // Nonmanual sort deliberately survives navigation, including a saved view's A–Z sort.
  // Assert rendered order as well as the selected option.
  await expectTitles(page, titleOrder);
  await expect(sort).toHaveValue('title');
  await openFilters(page);
  await expect(page.getByRole('group', { name: 'Library categories', exact: true }).locator('input[type=checkbox]:checked')).toHaveCount(0);
  await expect(page.getByLabel('Saved filter', { exact: true })).toHaveValue('');

  // The same policy applies to direct toolbar choices, not just saved views.
  await sort.selectOption('rating');
  await status.selectOption('watching');
  await page.getByRole('group', { name: 'Library categories', exact: true }).getByRole('checkbox', { name: 'Drama', exact: true }).check();
  await page.getByLabel('Title type', { exact: true }).selectOption('tv');
  await page.getByLabel('Maximum minutes', { exact: true }).fill('30');
  await page.getByLabel('Maximum minutes', { exact: true }).blur();
  await expectTitles(page, ['Zebra Drama']);
  await navigate(page, 'Playlists');
  await navigate(page, 'My library');
  await expect(status).toHaveValue('all');
  await expect(sort).toHaveValue('rating');
  await expectTitles(page, ['Zebra Drama', 'Middle Comedy', 'Alpha Drama']);
  await openFilters(page);
  await expect(page.getByRole('group', { name: 'Library categories', exact: true }).locator('input[type=checkbox]:checked')).toHaveCount(0);
  await expect(page.getByLabel('Title type', { exact: true })).toHaveValue('all');
  await expect(page.getByLabel('Maximum minutes', { exact: true })).toHaveValue('');
  expect(await persisted(page)).toEqual(before);
});

test('legacy manual saved view normalizes only in the library and playlist order is preserved', async ({
  page,
}) => {
  const before = await persisted(page);
  await page.getByLabel('Saved filter', { exact: true }).selectOption('filter:manual');
  await expect(page.getByLabel('Sort saved titles', { exact: true })).toHaveValue('recent');
  await page.getByRole('group', { name: 'Library categories', exact: true }).getByRole('checkbox', { name: 'Drama', exact: true }).check();
  await expectTitles(page, ['Alpha Drama', 'Zebra Drama']);
  await expect(page.getByLabel('Sort saved titles', { exact: true })).toHaveValue('recent');
  await navigate(page, 'Playlists');
  await page.locator('.playlist-card').filter({ hasText: 'Watch later' }).click();
  await expect(page.getByLabel('Sort saved titles', { exact: true })).toHaveValue('manual');
  await expectTitles(page, titles);
  await expect(page.getByRole('button', { name: 'Later, Zebra Drama', exact: true })).toBeVisible();
  await openFilters(page);
  await page.getByLabel('Saved filter', { exact: true }).selectOption('filter:watching');
  await expectTitles(page, ['Zebra Drama']);
  await page.getByLabel('Saved filter', { exact: true }).selectOption('filter:manual');
  await expectTitles(page, titles);
  await page.getByLabel('Sort saved titles', { exact: true }).selectOption('title');
  await expectTitles(page, titleOrder);
  await page.getByRole('button', { name: 'Clear all filters', exact: true }).click();
  await expectTitles(page, recentOrder);
  await navigate(page, 'My library');
  await navigate(page, 'Playlists');
  await page.locator('.playlist-card').filter({ hasText: 'Watch later' }).click();
  await expectTitles(page, titles);
  await expect(page.getByLabel('Sort saved titles', { exact: true })).toHaveValue('manual');
  await navigate(page, 'My library');
  await expect(page.getByLabel('Sort saved titles', { exact: true })).toHaveValue('recent');
  await expectTitles(page, recentOrder);
  expect(await persisted(page)).toEqual(before);
});

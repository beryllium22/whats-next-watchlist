import { expect, test, type Page } from '@playwright/test';
import { initialState, reduceLibrary } from '../src/core/model';
import type { LibraryState, Media } from '../src/core/types';
import { holdWrites, releaseWrites } from './helpers/idb';

const canonical: Media = {
  id: 'tmdb:tv:101',
  provider: 'tmdb',
  providerId: '101',
  kind: 'tv',
  title: 'Saved canonical title',
  description: '',
  genres: [],
  externalIds: { imdb: 'tt1234567' },
};
const other: Media = {
  ...canonical,
  id: 'tvmaze:2',
  provider: 'tvmaze',
  providerId: '2',
  title: 'Second title',
  externalIds: undefined,
};
const playlist = (page: Page, name: string) =>
  page.locator('.sidebar-list').filter({ hasText: name });
async function readState(page: Page): Promise<LibraryState> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('whats-next-library', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('library').objectStore('library').get('current');
          read.onsuccess = () => {
            db.close();
            resolve(read.result);
          };
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
        };
      }),
  );
}

test.beforeEach(async ({ page, context }) => {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/shows' && Number(url.searchParams.get('page')) === 0)
      return route.fulfill({
        json: [
          { id: 1, name: 'Provider candidate title', genres: [], externals: { imdb: 'tt1234567' } },
        ],
      });
    return route.fulfill({ status: 404 });
  });
  await page.goto('/');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  let state = initialState();
  for (const media of [canonical, other])
    state = reduceLibrary(state, { type: 'addMedia', media, playlistId: 'watch-later' });
  state = reduceLibrary(state, {
    type: 'setProgress',
    mediaId: canonical.id,
    patch: { status: 'watching', episodesWatched: 0 },
  });
  for (const [id, name] of [
    ['first', 'First destination'],
    ['second', 'Second destination'],
  ]) {
    state = reduceLibrary(state, { type: 'createPlaylist', id, name });
    state = reduceLibrary(state, { type: 'addToPlaylist', playlistId: id, mediaId: other.id });
  }
  state.settings.celebrationsEnabled = false;
  await page.evaluate(
    (value) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('whats-next-library', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('library', 'readwrite');
          tx.objectStore('library').put(value, 'current');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    state,
  );
  await page.reload();
  await expect(
    page.getByRole('button', { name: `View ${canonical.title}`, exact: true }),
  ).toBeVisible();
});

test('catalog actions follow the latest destination and retain the original provider candidate', async ({
  page,
}) => {
  for (const name of ['First destination', 'Second destination']) {
    await playlist(page, name).click();
    await page.getByRole('button', { name: 'Add titles', exact: true }).first().click();
    await page
      .getByRole('button', { name: `Add ${canonical.title} to ${name}`, exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: `Manage playlists for ${canonical.title}`, exact: true }),
    ).toBeVisible();
    const saved = await readState(page);
    // Passing the displayed canonical object instead loses this newly discovered alias.
    expect(saved.aliases['tvmaze:1']).toBe(canonical.id);
    expect(saved.playlists.find((list) => list.name === name)?.mediaIds).toContain(canonical.id);
    expect(Object.keys(saved.media)).toHaveLength(2);
  }
  await page.reload();
  const saved = await readState(page);
  for (const id of ['first', 'second'])
    expect(saved.playlists.find((list) => list.id === id)?.mediaIds).toEqual([
      other.id,
      canonical.id,
    ]);
});

test('reorder and remove use the active playlist after switching between the same cards', async ({
  page,
}) => {
  for (const name of ['First destination', 'Second destination']) {
    await playlist(page, name).click();
    await page.getByRole('button', { name: 'Add titles', exact: true }).first().click();
    await page
      .getByRole('button', { name: `Add ${canonical.title} to ${name}`, exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: `Manage playlists for ${canonical.title}`, exact: true }),
    ).toBeVisible();
  }
  await playlist(page, 'First destination').click();
  await page.getByRole('button', { name: `Earlier, ${canonical.title}`, exact: true }).click();
  await expect(page.getByTestId('media-card').locator('.title-button')).toHaveText([
    canonical.title,
    other.title,
  ]);
  await playlist(page, 'Second destination').click();
  await page.getByRole('button', { name: `Earlier, ${canonical.title}`, exact: true }).click();
  await expect(page.getByTestId('media-card').locator('.title-button')).toHaveText([
    canonical.title,
    other.title,
  ]);
  await page
    .getByRole('button', { name: `Remove ${canonical.title} from this playlist`, exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Remove titles from a playlist' })
    .getByRole('button', { name: 'Remove from this playlist', exact: true })
    .click();
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  const saved = await readState(page);
  expect(saved.playlists.find((list) => list.id === 'first')?.mediaIds).toEqual([
    canonical.id,
    other.id,
  ]);
  expect(saved.playlists.find((list) => list.id === 'second')?.mediaIds).toEqual([other.id]);
  expect(saved.media[canonical.id]).toBeDefined();
});

test('alias card increments use fresh progress after rerenders and ignore duplicate pending clicks', async ({
  page,
}) => {
  const increment = page.getByRole('button', {
    name: `+1 episode, ${canonical.title}`,
    exact: true,
  });
  for (const expected of [1, 2]) {
    await holdWrites(page);
    await increment.click();
    const pending = page.getByRole('button', { name: `Saving…, ${canonical.title}`, exact: true });
    await expect(pending).toHaveAttribute('aria-disabled', 'true');
    await pending.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await releaseWrites(page);
    await expect(increment).toHaveAttribute('aria-disabled', 'false');
    expect((await readState(page)).progress[canonical.id].episodesWatched).toBe(expected);
  }
  await page.reload();
  expect((await readState(page)).progress[canonical.id].episodesWatched).toBe(2);
});

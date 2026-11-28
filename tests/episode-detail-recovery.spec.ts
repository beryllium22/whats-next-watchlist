import { expandDisclosure } from './helpers/disclosures';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { initialState, reduceLibrary } from '../src/core/model';
import type { LibraryState, Media } from '../src/core/types';
import { navigate } from './helpers/navigation';

const title: Media = {
  id: 'tvmaze:1',
  provider: 'tvmaze',
  providerId: '1',
  kind: 'tv',
  title: 'Saved episode history',
  description: 'Previously saved details.',
  genres: ['Drama'],
  totalEpisodes: 12,
  totalSeasons: 2,
};
const episode = { id: 'tvmaze:episode:10', season: 1, number: 1, title: 'Saved pilot' };
function fixture(): LibraryState {
  const now = '2026-01-01T12:00:00.000Z';
  let state = reduceLibrary(
    initialState(),
    { type: 'addMedia', media: title, playlistId: 'watch-later' },
    now,
  );
  state = reduceLibrary(
    state,
    {
      type: 'setProgress',
      mediaId: title.id,
      patch: {
        status: 'watching',
        episodesWatched: 4,
        season: 2,
        episode: 1,
        positionMinutes: 8,
        notes: 'Keep my place',
      },
    },
    now,
  );
  state = reduceLibrary(
    state,
    {
      type: 'episodeTracking',
      action: {
        type: 'cache',
        mediaId: title.id,
        sourceId: title.id,
        episodes: [episode],
      },
    },
    now,
  );
  state = reduceLibrary(
    state,
    {
      type: 'episodeTracking',
      action: {
        type: 'mark',
        mediaId: title.id,
        sessionId: 'original',
        episode,
        status: 'watched',
      },
    },
    now,
  );
  state.settings = { ...state.settings, soundEnabled: false, celebrationsEnabled: false };
  return state;
}

async function persisted(page: Page): Promise<LibraryState> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('whats-next-library', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('library').objectStore('library').get('current');
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
          read.onsuccess = () => {
            db.close();
            resolve(read.result);
          };
        };
      }),
  );
}

for (const variant of ['malformed', 'oversized'] as const) {
  test(`${variant} detail episodes preserve saved data and allow manual progress`, async ({
    page,
    context,
  }, testInfo) => {
    const regular = { id: 10, season: 1, number: 1, name: 'Provider pilot' };
    const episodes =
      variant === 'malformed'
        ? [regular, { id: 11, season: 1 }]
        : Array.from({ length: 5_001 }, (_, index) => ({
            ...regular,
            id: index + 1,
            number: index + 1,
          }));
    let detailRequests = 0;
    await context.route('https://api.tvmaze.com/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/shows/1' && url.searchParams.get('embed') === 'episodes') {
        detailRequests += 1;
        return route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json: {
            id: 1,
            name: 'Unaccepted provider metadata',
            genres: ['Comedy'],
            _embedded: { episodes },
          },
        });
      }
      return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: [] });
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Browse catalog', exact: true })).toBeVisible();
    await page.evaluate(
      (state) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('whats-next-library', 1);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('library', 'readwrite');
            tx.objectStore('library').put(state, 'current');
            tx.onerror = () => {
              db.close();
              reject(tx.error);
            };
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
    const before = await persisted(page);
    await page.getByRole('button', { name: `View ${title.title}`, exact: true }).click();
    let dialog = page.getByRole('dialog', { name: title.title, exact: true });
    const error =
      variant === 'malformed'
        ? 'incomplete or invalid episode list'
        : 'exceeds the supported 5,000-episode limit';
    await expect(dialog.getByText(new RegExp(error))).toBeVisible();
    await expect(dialog).toContainText('You can still update your saved progress.');
    await expandDisclosure(dialog, 'Adjust count & bookmark');
    await expect(dialog.getByText('12 listed by the catalog', { exact: true })).toBeVisible();
    await expect(dialog.getByLabel('Episodes finished', { exact: true })).toHaveValue('4');
    await expect(dialog.getByLabel('Last season', { exact: true })).toHaveValue('2');
    await expect(dialog.getByLabel('Last episode', { exact: true })).toHaveValue('1');
    await expect(dialog.getByLabel('Last episode you finished', { exact: true })).toHaveCount(0);
    expect(detailRequests).toBe(1);
    expect(await persisted(page)).toEqual(before);

    await expandDisclosure(dialog, 'Adjust count & bookmark');
    await dialog.getByLabel('Episodes finished', { exact: true }).fill('5');
    await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
    await expect(
      dialog.getByText('Progress saved in every playlist.', { exact: true }),
    ).toBeVisible();
    const after = await persisted(page);
    for (const key of ['media', 'playlists', 'episodeTracking', 'aliases'] as const)
      expect(after[key]).toEqual(before[key]);
    expect(after.history.slice(0, before.history.length)).toEqual(before.history);
    expect(after.history).toHaveLength(before.history.length + 1);
    expect(after.progress[title.id]).toMatchObject({
      ...before.progress[title.id],
      episodesWatched: 5,
      updatedAt: after.progress[title.id].updatedAt,
    });
    await page.screenshot({
      path: testInfo.outputPath(`${variant}-manual-progress.png`),
      fullPage: true,
    });

    await page.reload();
    await navigate(page, 'My library');
    expect(await persisted(page)).toEqual(after);
    await page.getByRole('button', { name: `View ${title.title}`, exact: true }).click();
    dialog = page.getByRole('dialog', { name: title.title, exact: true });
    await expect(dialog.getByText(new RegExp(error))).toBeVisible();
    await expect(dialog.getByLabel('Episodes finished', { exact: true })).toHaveValue('5');
    await expandDisclosure(dialog, 'Adjust count & bookmark');
    await expect(dialog.getByText('12 listed by the catalog', { exact: true })).toBeVisible();
    expect(detailRequests).toBe(2);
    expect(await persisted(page)).toEqual(after);
  });
}

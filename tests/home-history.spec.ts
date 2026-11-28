import { expect, test, type Page } from '@playwright/test';
import { initialState, getProgress } from '../src/core/model';
import { validateBackup } from '../src/core/backup';
import type { LibraryState, Media, HistoryEvent } from '../src/core/types';

const tv: Media = {
  id: 'custom:series',
  provider: 'custom',
  providerId: 'series',
  kind: 'tv',
  title: 'Bookmark series',
  description: '',
  genres: [],
  totalEpisodes: 24,
};
const movie: Media = {
  ...tv,
  id: 'custom:movie',
  providerId: 'movie',
  kind: 'movie',
  title: 'Bookmark movie',
  runtimeMinutes: 120,
};
async function seed(page: Page, state: LibraryState) {
  validateBackup(state);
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
}
async function savedState(page: Page) {
  return page.evaluate(
    () =>
      new Promise<LibraryState>((resolve, reject) => {
        const open = indexedDB.open('whats-next-library', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('library', 'readonly');
          const request = tx.objectStore('library').get('current');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
          tx.oncomplete = () => db.close();
        };
      }),
  );
}
function library(watching = true) {
  const state = initialState();
  state.media[tv.id] = tv;
  state.progress[tv.id] = {
    ...getProgress(state, tv.id),
    status: watching ? 'watching' : 'planned',
    season: 2,
    episode: 4,
    episodesWatched: 9,
  };
  return state;
}
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [] }));
  await page.goto('/');
  await expect(page.getByRole('searchbox', { name: 'Search catalog' })).toBeVisible();
});

test('first-run browsing is compact; returning users see compact Discover and real resume bookmarks', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.hero')).toBeHidden();
  await page.locator('.catalog-getting-started > summary').click();
  await expect(page.locator('.hero')).toBeVisible();
  await expect(page.locator('.continue-section')).toHaveCount(0);
  await seed(page, library());
  await expect(page.locator('.hero')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Discover', exact: true })).toBeVisible();
  const card = page.locator('.continue-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('S2 · E4');
  const rect = await card.boundingBox();
  expect(rect!.width).toBeLessThanOrEqual(380);
  expect(rect!.y + rect!.height).toBeLessThan(900);
  await expect(page.getByRole('searchbox', { name: 'Search catalog' })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('discover-returning-after.png') });
  await page.setViewportSize({ width: 760, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(760);
  await expect(card).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('discover-returning-small-desktop-after.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.continue-section').getByRole('button', { name: 'View all' }).click();
  await expect(page.getByTestId('resume-card')).toContainText('Saved bookmark: S2 · E4');
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Discover', exact: true })
    .click();
  await card.click();
  await expect(page.getByRole('dialog', { name: tv.title, exact: true })).toBeVisible();
});

test('saved but unwatched library has no empty Continue strip; movies show minutes and strip caps at four', async ({
  page,
}) => {
  await seed(page, library(false));
  await expect(page.locator('.hero')).toHaveCount(0);
  await expect(page.locator('.continue-section')).toHaveCount(0);
  const state = library();
  for (let i = 0; i < 5; i++) {
    const m = { ...movie, id: `custom:movie${i}`, providerId: `movie${i}`, title: `Movie ${i}` };
    state.media[m.id] = m;
    state.progress[m.id] = {
      ...getProgress(state, m.id),
      status: 'watching',
      positionMinutes: 42,
      updatedAt: `2026-10-31T12:0${i}:00.000Z`,
    };
  }
  state.progress[tv.id].updatedAt = '2026-10-30T12:00:00.000Z';
  await seed(page, state);
  await expect(page.locator('.continue-card')).toHaveCount(4);
  await expect(page.locator('.continue-card').first()).toContainText('Movie 4');
  for (const card of await page.locator('.continue-card').all())
    await expect(card).toContainText('Paused at 42 min');
});

for (const timezoneId of ['America/New_York', 'Asia/Tokyo']) {
  test.describe(`history in ${timezoneId}`, () => {
    test.use({ timezoneId });
    test('groups local days and consecutive additions, expands accessibly, and keeps stored history unchanged', async ({
      page,
    }, testInfo) => {
      // UTC midnight is still yesterday in New York and today in Tokyo.
      await page.clock.setFixedTime(new Date('2026-11-01T12:00:00Z'));
      const state = library();
      state.media[movie.id] = movie;
      state.progress[movie.id] = getProgress(state, movie.id);
      const progress = { ...state.progress[tv.id], positionMinutes: 0 };
      const entry = (
        id: string,
        timestamp: string,
        type: HistoryEvent['type'],
        mediaId = tv.id,
      ): HistoryEvent => ({ id, mediaId, timestamp, type, progress });
      state.history = [
        entry('old', '2026-10-29T12:00:00Z', 'added'),
        entry('boundary', '2026-11-01T00:30:00Z', 'added'),
        entry('first', '2026-11-01T10:00:00Z', 'added'),
        entry('progress', '2026-11-01T10:05:00Z', 'progress'),
        entry('a', '2026-11-01T10:10:00Z', 'added'),
        entry('b', '2026-11-01T10:11:00Z', 'added', movie.id),
      ];
      await seed(page, state);
      const before = (await savedState(page)).history;
      await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('button', { name: 'Watch history', exact: true })
        .click();
      await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Yesterday', exact: true })).toHaveCount(
        timezoneId === 'America/New_York' ? 1 : 0,
      );
      const group = page.locator('.history-added-group').first();
      await expect(group.locator('summary')).toContainText('Added 2 titles');
      await expect(group.locator('summary')).toContainText('Bookmark movie, Bookmark series');
      await expect(group).not.toHaveAttribute('open');
      await expect(group.locator('.history-row')).toHaveCount(2);
      await expect(group.locator('.history-row').first()).not.toBeVisible();
      const progressRow = page.locator('.history-row').filter({ hasText: '9 episodes logged' });
      await expect(progressRow).toContainText('S2 · E4');
      await expect(progressRow).toBeVisible();
      await group.locator('summary').focus();
      await page.keyboard.press('Enter');
      await expect(group).toHaveAttribute('open', '');
      await expect(group.locator('.history-row').first()).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath('history-grouped-after.png'),
        fullPage: true,
      });
      await group.locator('.history-row').first().click();
      await expect(page.getByRole('dialog', { name: movie.title, exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
      expect((await savedState(page)).history).toEqual(before);
    });
  });
}

test('earlier history remains reachable across a collapsed group pagination boundary', async ({
  page,
}) => {
  const state = library();
  state.history = Array.from({ length: 43 }, (_, index) => ({
    id: `event-${index}`,
    mediaId: tv.id,
    type: 'added' as const,
    timestamp: `2026-10-31T12:${String(index).padStart(2, '0')}:00.000Z`,
    progress: state.progress[tv.id],
  }));
  await seed(page, state);
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Watch history', exact: true })
    .click();
  await expect(page.locator('summary')).toContainText('Added 40 titles');
  await page.getByRole('button', { name: 'Earlier entries' }).click();
  await expect(page.locator('summary')).toContainText('Added 43 titles');
  await page.locator('summary').click();
  await expect(page.locator('.history-row')).toHaveCount(43);
  await expect(page.getByRole('button', { name: 'Earlier entries' })).toHaveCount(0);
  expect((await savedState(page)).history).toEqual(state.history);
});

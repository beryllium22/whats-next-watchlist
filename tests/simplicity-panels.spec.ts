import { expect, test, type Page } from '@playwright/test';
import { initialState, reduceLibrary } from '../src/core/model';
import type { LibraryState, Media } from '../src/core/types';
import { navigate } from './helpers/navigation';
import { settingsCategory } from './helpers/settings';

const media: Media = { id: 'tvmaze:41', provider: 'tvmaze', providerId: '41', kind: 'tv', title: 'Simple progress', description: '', genres: ['Drama'], totalEpisodes: 12 };
async function readState(page: Page): Promise<LibraryState> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('whats-next-library', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction('library').objectStore('library').get('current');
      read.onsuccess = () => { db.close(); resolve(read.result); };
      read.onerror = () => { db.close(); reject(read.error); };
    };
  }));
}
async function openProgress(page: Page, title: Media = media) {
  let state = reduceLibrary(initialState(), { type: 'addMedia', media: title, playlistId: 'watch-later' });
  state = reduceLibrary(state, { type: 'setProgress', mediaId: title.id, patch: { status: 'watching', episodesWatched: 4, season: 1, episode: 4 } });
  await page.evaluate(value => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('whats-next-library', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('library', 'readwrite');
      tx.objectStore('library').put(value, 'current');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), state);
  await page.reload();
  await navigate(page, 'My library');
  await page.getByRole('button', { name: `View ${title.title}`, exact: true }).click();
  return page.getByRole('dialog', { name: title.title, exact: true });
}
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', route => route.fulfill({ json: new URL(route.request().url()).pathname === '/shows/41' ? { id: 41, name: media.title, genres: ['Drama'], _embedded: { episodes: Array.from({ length: 12 }, (_, i) => ({ id: i + 1, season: 1, number: i + 1, name: `Episode ${i + 1}` })) } } : [] }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Browse catalog', exact: true })).toBeVisible();
});

for (const width of [1440, 760]) {
  test(`files guidance puts list transfer before advanced recovery at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await navigate(page, 'Settings');
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
    await settingsCategory(dialog, 'Files & portability');
    await expect(dialog.getByRole('region', { name: 'Move your library' })).toContainText('stored in this browser profile');
    await expect(dialog.getByRole('button', { name: 'Export lists', exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Export backup', exact: true })).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath(`files-default-${width}.png`), fullPage: true });
    await dialog.locator('summary').filter({ hasText: 'Advanced recovery' }).click();
    await expect(dialog.getByRole('button', { name: 'Export backup', exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Import backup', exact: true })).toBeVisible();
    await expect(dialog.getByLabel(/Backup reminder/)).toBeVisible();
  });
}

test('portable app leads with the whole closed folder, not a full-backup task', async ({ page }) => {
  await page.evaluate(() => {
    const status = { available: true, enabled: false, lastSaved: null, lastAutomatic: null, error: null, retention: 7 };
    window.whatsNextBackups = { status: async () => status, configure: async () => status, save: async () => ({ outcome: 'canceled', status }) };
  });
  await navigate(page, 'Settings');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(dialog, 'Files & portability');
  await expect(dialog.getByRole('region', { name: 'Move your library' })).toContainText('Close Whats Next, then copy the entire portable folder, including Data');
  await expect(dialog.getByRole('button', { name: 'Export lists', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Export backup', exact: true })).toBeHidden();
});

test('collapsed personal fields retain dirty protection and preserve progress when saved', async ({ page }, testInfo) => {
  const dialog = await openProgress(page);
  const before = await readState(page);
  await expect(dialog.getByRole('combobox', { name: 'Watch status', exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Last episode you finished', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Episodes finished', { exact: true })).toBeHidden();
  await expect(dialog.getByLabel(/Notes for next time/)).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('progress-common-first.png'), fullPage: true });
  const notes = dialog.locator('summary').filter({ hasText: 'Notes & personal rating' });
  await notes.click();
  await dialog.getByLabel(/Notes for next time/).fill('Remember this note');
  await notes.click();
  await page.keyboard.press('Escape');
  await expect(dialog.getByText('You have unsaved progress.', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.', { exact: true })).toBeVisible();
  const after = await readState(page);
  expect(after.progress[media.id]).toMatchObject({ ...before.progress[media.id], notes: 'Remember this note', updatedAt: after.progress[media.id].updatedAt });
  expect(after.history.slice(0, before.history.length)).toEqual(before.history);
  expect(after.episodeTracking).toEqual(before.episodeTracking);
});

test('a hidden invalid manual count reopens for correction without saving', async ({ page }) => {
  const dialog = await openProgress(page);
  const before = await readState(page);
  const summary = dialog.locator('summary').filter({ hasText: 'Adjust count & bookmark' });
  await summary.click();
  const count = dialog.getByLabel('Episodes finished', { exact: true });
  await count.fill('-1');
  await summary.click();
  await expect(count).toBeHidden();
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(count).toBeVisible();
  await expect(count).toBeFocused();
  expect((await readState(page)).progress[media.id]).toEqual(before.progress[media.id]);
});

test('movie progress uses a resume-position disclosure without episode controls', async ({ page }) => {
  const dialog = await openProgress(page, { ...media, id: 'custom:movie', provider: 'custom', providerId: 'movie', kind: 'movie', title: 'Simple movie', totalEpisodes: undefined });
  const resume = dialog.locator('summary').filter({ hasText: 'Resume position' });
  await expect(resume).toBeVisible();
  await expect(dialog.getByLabel(/Paused at minute/)).toBeHidden();
  await expect(dialog.getByLabel('Episodes finished', { exact: true })).toHaveCount(0);
  await resume.click();
  await expect(dialog.getByLabel(/Paused at minute/)).toBeVisible();
});

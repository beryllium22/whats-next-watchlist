import { manualAddButton } from './helpers/manual-add';
import { expandDisclosure } from './helpers/disclosures';
import { expect, test, type Page } from '@playwright/test';
import { initialState, reduceLibrary } from '../src/core/model';
import type { LibraryState, Media } from '../src/core/types';
import { navigate } from './helpers/navigation';
import { failWrites, holdWrites, releaseWrites, type ProbeWindow } from './helpers/idb';

const media: Media = { id: 'tvmaze:1', provider: 'tvmaze', providerId: '1', kind: 'tv', title: 'Growing series', description: '', genres: ['Drama'], totalEpisodes: 12 };
async function writeState(page: Page, state: LibraryState) {
  await page.evaluate(value => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('whats-next-library', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result; const tx = db.transaction('library', 'readwrite');
      tx.objectStore('library').put(value, 'current');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), state);
  await page.reload();
}
async function readState(page: Page): Promise<LibraryState> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('whats-next-library', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result; const read = db.transaction('library').objectStore('library').get('current');
      read.onsuccess = () => { db.close(); resolve(read.result); };
      read.onerror = () => { db.close(); reject(read.error); };
    };
  }));
}
test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value: unknown, key?: IDBValidKey) {
      if ((window as ProbeWindow).failWrites) throw new DOMException('Fixture failure', 'QuotaExceededError');
      return key === undefined ? original.call(this, value) : original.call(this, value, key);
    };
  });
  await context.route('https://api.tvmaze.com/**', route => {
    if (new URL(route.request().url()).pathname === '/shows/1') return route.fulfill({ json: {
      id: 1, name: media.title, genres: ['Drama'], _embedded: { episodes: Array.from({ length: 24 }, (_, i) => ({ id: i + 1, season: i < 12 ? 1 : 2, number: i % 12 + 1, name: `Part ${i + 1}` })) },
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Browse catalog', exact: true })).toBeVisible();
});

test('unrelated completed-title edits preserve progress after catalog growth; explicit completion catches up', async ({ page }, testInfo) => {
  let state = reduceLibrary(initialState(), { type: 'addMedia', media, playlistId: 'watch-later' });
  state = reduceLibrary(state, { type: 'setProgress', mediaId: media.id, patch: { status: 'completed', season: 1, episode: 12 } });
  state.settings.celebrationsEnabled = false;
  const original = state.progress[media.id];
  await writeState(page, state);
  await navigate(page, 'My library');
  await page.getByRole('button', { name: `View ${media.title}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: media.title, exact: true });
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await expect(dialog.getByText('24 listed by the catalog', { exact: true })).toBeVisible();
  const before = await readState(page);
  await expandDisclosure(dialog, 'Notes & personal rating');
  await dialog.getByLabel(/Notes for next time/).fill('New note only');
  await expandDisclosure(dialog, 'Notes & personal rating');
  await dialog.getByLabel(/Your rating/).selectOption('8');
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.', { exact: true })).toBeVisible();
  let saved = await readState(page);
  expect(saved.progress[media.id]).toMatchObject({ ...original, notes: 'New note only', userRating: 8, updatedAt: saved.progress[media.id].updatedAt });
  expect(saved.history.slice(0, before.history.length)).toEqual(before.history);
  expect(saved.history.at(-1)?.progress.episodesWatched).toBe(12);
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByLabel('Episodes finished', { exact: true }).fill('10');
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.', { exact: true })).toBeVisible();
  saved = await readState(page);
  expect(saved.progress[media.id]).toMatchObject({ status: 'completed', episodesWatched: 10, season: 1, episode: 12 });
  await page.screenshot({ path: testInfo.outputPath('completed-edit-preserved.png') });
  await dialog.getByRole('button', { name: 'Mark complete', exact: true }).click();
  await expect(dialog.getByLabel('Episodes finished', { exact: true })).toHaveValue('24');
  await expect(dialog.getByLabel('Last season', { exact: true })).toHaveValue('2');
  await expect(dialog.getByLabel('Last episode', { exact: true })).toHaveValue('12');
  saved = await readState(page);
  expect(saved.progress[media.id]).toMatchObject({ episodesWatched: 24, season: 2, episode: 12, completedAt: original.completedAt });
  await page.reload();
  expect((await readState(page)).progress[media.id]).toEqual(saved.progress[media.id]);
});

test('custom-title dirty draft survives repeated Escape, backdrop and failed save; pristine cancel stays simple', async ({ page }, testInfo) => {
  const open = (await manualAddButton(page));
  await open.click();
  let dialog = page.getByRole('dialog', { name: 'Add custom title', exact: true });
  await page.keyboard.press('Escape'); await expect(dialog).toBeHidden();
  await open.click();
  dialog = page.getByRole('dialog', { name: 'Add custom title', exact: true });
  await dialog.getByLabel('Title', { exact: true }).fill('Draft to protect');
  await dialog.getByLabel(/Description/).fill('A substantial description');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await expect(dialog.getByText('You have unsaved changes.', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue('Draft to protect');
  await expect(dialog.getByLabel(/Description/)).toHaveValue('A substantial description');
  await expect(dialog.getByRole('button', { name: 'Keep editing', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue('Draft to protect');
  await page.mouse.click(2, 2);
  await expect(dialog.getByRole('button', { name: 'Keep editing', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await failWrites(page, true);
  await dialog.getByRole('button', { name: 'Add to my library', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('storage is full');
  await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue('Draft to protect');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('custom-draft-confirmation.png') });
  await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  await failWrites(page, false);
  expect(Object.keys((await readState(page)).media)).toHaveLength(0);
});

test('playlist editing and quick-create guard unsaved drafts without undoing saved membership', async ({ page }) => {
  await page.getByRole('button', { name: 'Create playlist', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'New playlist', exact: true });
  await editor.getByLabel('Playlist name', { exact: true }).fill('Keep my queue');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await editor.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await editor.getByRole('button', { name: 'Create playlist', exact: true }).click();
  await expect(editor).toBeHidden();
  await navigate(page, 'Discover');
  await (await manualAddButton(page)).click();
  const custom = page.getByRole('dialog', { name: 'Add custom title', exact: true });
  await custom.getByLabel('Title', { exact: true }).fill('Saved title');
  await custom.getByRole('button', { name: 'Add to my library', exact: true }).click();
  await expect(custom).toBeHidden();
  await navigate(page, 'My library');
  await page.getByRole('button', { name: 'Manage playlists for Saved title', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Add to playlists', exact: true });
  const membership = picker.getByRole('checkbox', { name: 'Keep my queue', exact: true });
  await expect(membership).not.toBeChecked();
  await membership.click();
  await expect(membership).toBeChecked();
  await expect(picker.getByRole('status')).toContainText('Added to Keep my queue');
  await picker.getByRole('button', { name: 'New playlist', exact: true }).click();
  await picker.getByLabel('Playlist name', { exact: true }).fill('Unsaved quick queue');
  await picker.getByRole('button', { name: 'Done', exact: true }).click();
  await picker.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(picker).toBeHidden();
  const state = await readState(page);
  expect(state.playlists.some(p => p.name === 'Unsaved quick queue')).toBe(false);
  expect(state.playlists.find(p => p.name === 'Keep my queue')?.mediaIds).toHaveLength(1);
});

test('history searches older entries before pagination, filters types, and does not mutate history', async ({ page }, testInfo) => {
  let state = initialState();
  for (let i = 0; i < 45; i++) state = reduceLibrary(state, { type: 'addMedia', media: { ...media, provider: 'custom', id: `custom:${i}`, providerId: String(i), title: i === 0 ? 'Older Istanbul title' : `Other title ${i}` } });
  state = reduceLibrary(state, { type: 'setProgress', mediaId: 'custom:0', patch: { episodesWatched: 2 } });
  await writeState(page, state);
  const original = (await readState(page)).history;
  await navigate(page, 'Watch history');
  await page.getByRole('searchbox', { name: 'Search history by title', exact: true }).fill('istanbul');
  await expect(page.getByRole('status').filter({ hasText: '2 matching entries' })).toBeVisible();
  await page.getByLabel('Entry type', { exact: true }).selectOption('added');
  await expect(page.getByRole('status').filter({ hasText: '1 matching entry' })).toBeVisible();
  await expect(page.locator('.history-row')).toHaveCount(1);
  await expect(page.locator('.history-row')).toContainText('Older Istanbul title');
  await page.getByRole('searchbox', { name: 'Search history by title', exact: true }).fill('missing');
  await expect(page.getByText('No matching history. Try another title or clear the filters.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear history filters', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '46 matching entries' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Earlier entries', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Earlier entries', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Earlier entries', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 760, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('history-search-small-desktop.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(760);
  expect((await readState(page)).history).toEqual(original);
});


test('pending save cannot be dismissed through an already-open discard prompt', async ({ page }) => {
  await (await manualAddButton(page)).click();
  const dialog = page.getByRole('dialog', { name: 'Add custom title', exact: true });
  await dialog.getByLabel('Title', { exact: true }).fill('Saved once');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await holdWrites(page);
  await dialog.getByRole('button', { name: 'Add to my library', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Discard changes', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await releaseWrites(page);
  await expect(dialog).toBeHidden();
  expect(Object.values((await readState(page)).media).filter(item => item.title === 'Saved once')).toHaveLength(1);
});

import { manualAddButton } from './helpers/manual-add';
import { settingsRecovery } from './helpers/settings';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile, unlink } from 'node:fs/promises';
import { archiveLines, parseBackupFile } from '../src/core/backup-file';
import { getProgress, initialState } from '../src/core/model';
import type { LibraryState } from '../src/core/types';

function fixture(count = 3, large = false): LibraryState {
  const state = initialState();
  for (let i = 0; i < count; i++) {
    const id = `custom:backup-${i}`;
    const progress = { ...getProgress(state, id), notes: `Keep my note ${i}: 猫 🐈`, status: 'watching' as const, season: 2, episode: 3, episodesWatched: 8, positionMinutes: 12.5 };
    state.media[id] = { id, provider: 'custom', providerId: String(i), kind: 'custom', title: `Backup title ${i}`, genres: [], description: large ? 'x'.repeat(50_000) : '' };
    state.progress[id] = progress;
    state.history.push({ id: `event:backup-${i}`, mediaId: id, type: 'progress', timestamp: progress.updatedAt, progress });
    state.playlists[0].mediaIds.push(id);
  }
  state.watchSites = { sites: [{ id: 'site:one', name: 'My server', url: 'http://localhost:8096/' }], preferredSiteId: 'site:one', links: [{ mediaId: 'custom:backup-0', siteId: 'site:one', url: 'http://localhost:8096/title/0' }] };
  state.aliases['custom:previous'] = 'custom:backup-0';
  state.settings.celebrationsEnabled = false;
  return state;
}
async function settings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsRecovery(dialog);
  return dialog;
}
async function persisted(page: Page): Promise<LibraryState> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('whats-next-library', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result; const tx = db.transaction('library', 'readonly'); const get = tx.objectStore('library').get('current');
      get.onsuccess = () => resolve(get.result); get.onerror = () => reject(get.error); tx.oncomplete = () => db.close();
    };
  }));
}
test.beforeEach(async ({ page, context }) => {
  await context.route('https://api.tvmaze.com/**', (r) => r.fulfill({ json: [], headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/');
  await expect((await manualAddButton(page))).toBeVisible();
});

test('archive restore preserves all data; a truncated file leaves the current library intact', async ({ page }) => {
  const state = fixture(); const text = [...archiveLines(state)].join(''); const dialog = await settings(page);
  const upload = dialog.getByLabel('Import backup file', { exact: true });
  await upload.setInputFiles({ name: 'library.wnbackup', mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
  await dialog.getByRole('button', { name: 'Replace from backup', exact: true }).click();
  await expect(dialog.getByText('Your library was restored.', { exact: true })).toBeVisible();
  const restored = await persisted(page);
  expect({ ...restored, revision: state.revision }).toEqual(state);
  await upload.setInputFiles({ name: 'truncated.wnbackup', mimeType: 'application/octet-stream', buffer: Buffer.from(text.replace(/\["end",\d+\]\n$/, '')) });
  await expect(dialog.getByRole('button', { name: 'Replace from backup', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toContainText('incomplete');
  expect(await persisted(page)).toEqual(restored);
});

test('a large existing library exports automatically as an archive and restores through the GUI', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const state = fixture(700, true); // >32 MiB without making CI depend on enormous machine memory.
  await page.evaluate((state) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('whats-next-library', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result; const tx = db.transaction('library', 'readwrite'); tx.objectStore('library').put(state, 'current');
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
    };
  }), state);
  await page.reload();
  const dialog = await settings(page);
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export backup', exact: true }).click();
  const file = await pending; expect(file.suggestedFilename()).toMatch(/\.wnbackup$/);
  const target = testInfo.outputPath('large-library.wnbackup'); await file.saveAs(target);
  const bytes = await readFile(target); expect(bytes.byteLength).toBeGreaterThan(32 * 1024 * 1024);
  expect(await parseBackupFile(new Blob([new Uint8Array(bytes)]))).toEqual(state);
  await dialog.getByLabel('Import backup file', { exact: true }).setInputFiles(target);
  await dialog.getByRole('button', { name: 'Replace from backup', exact: true }).click();
  await expect(dialog.getByText('Your library was restored.', { exact: true })).toBeVisible();
  const restored = await persisted(page); expect({ ...restored, revision: state.revision }).toEqual(state);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Continue watching', exact: true }).click();
  await expect(page.getByTestId('resume-card')).toHaveCount(24);
  await expect(page.getByTestId('resume-card').first()).toContainText('Keep my note');
  await unlink(target); // Retain test evidence, not a bulky synthetic library artifact.
});

test('canceling a slowed archive read leaves the original library unchanged', async ({ page }) => {
  const before = await persisted(page);
  // Slow only chunk arrayBuffer reads, not file picker or JSON validation.
  await page.evaluate(() => {
    const original = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () { await new Promise((r) => setTimeout(r, 350)); return original.call(this); };
  });
  const dialog = await settings(page);
  await dialog.getByLabel('Import backup file', { exact: true }).setInputFiles({ name: 'cancel.wnbackup', mimeType: 'application/octet-stream', buffer: Buffer.from([...archiveLines(fixture(40, true))].join('')) });
  await expect(dialog.getByRole('combobox', { name: 'Theme', exact: true, includeHidden: true })).toBeDisabled();
  await expect(dialog.getByRole('combobox', { name: 'Accent color', exact: true, includeHidden: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel backup operation', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('canceled');
  expect(await persisted(page)).toEqual(before);
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeEnabled();
  await expect(dialog.getByRole('combobox', { name: 'Theme', exact: true, includeHidden: true })).toBeEnabled();
});

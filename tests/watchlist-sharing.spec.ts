import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { initialState, reduceLibrary } from '../src/core/model';
import type { LibraryState, Media } from '../src/core/types';

test.use({ screenshot: 'off' });

const timestamp = '2026-11-23T00:00:00.000Z';
const title = (providerId: string, name: string): Media => ({
  id: `custom:${providerId}`, provider: 'custom', providerId,
  kind: 'custom', title: name, description: '', genres: [],
});

test('import on the Playlists overview creates a separate list; selected export is ordered and private', async ({ page }) => {
  const alpha = title('alpha', 'Alpha title');
  const zulu = title('zulu', 'Zulu title');
  const unrelated = title('unrelated', 'Unrelated title');
  const source = {
    format: 'whats-next-lists', version: 1, exportedAt: timestamp, titles: [{ ...alpha, title: 'Sender replacement label' }, zulu],
    // Deliberately use the recipient's built-in list ID and a nonalphabetical title order.
    lists: [{ id: 'watch-later', name: 'Weekend queue', description: 'PRIVATE_LIST_DESCRIPTION', color: '#9b87ff',
      mediaIds: [zulu.id, alpha.id], createdAt: timestamp, updatedAt: timestamp }],
  };
  let library = initialState();
  library = reduceLibrary(library, { type: 'addMedia', media: {
    ...alpha, description: 'PRIVATE_TITLE_DESCRIPTION', sourceUrl: 'https://example.invalid/?token=PRIVATE_LINK',
    imageUrl: 'https://example.invalid/PRIVATE_IMAGE.png', backdropUrl: 'https://example.invalid/PRIVATE_BACKDROP.png',
  } }, timestamp);
  library = reduceLibrary(library, { type: 'addMedia', media: unrelated }, timestamp);
  library = reduceLibrary(library, { type: 'setProgress', mediaId: alpha.id,
    patch: { status: 'watching', episodesWatched: 3, notes: 'PRIVATE_PROGRESS_NOTE', userRating: 9 } }, timestamp);
  library.playlists[0].mediaIds = [unrelated.id];
  library.playlists[0].description = 'PRIVATE_ORIGINAL_LIST_DESCRIPTION';
  library.watchSites = {
    sites: [{ id: 'private-site', name: 'PRIVATE_WATCH_SITE', url: 'https://example.invalid/PRIVATE_HOME' }],
    preferredSiteId: 'private-site',
    links: [{ mediaId: alpha.id, siteId: 'private-site', url: 'https://example.invalid/PRIVATE_DIRECT_LINK' }],
  };

  // The real store owns schema creation; seed only the fixture record, then reload so the
  // application validates and reads it normally. No custom list exists before the import.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1(?::|\/)|localhost(?::|\/))/, route => route.abort());
  const overview = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Playlists', exact: true });
  const importButton = page.getByRole('button', { name: 'Import watchlist JSON', exact: true });
  await page.goto('/');
  await overview.click();
  await expect(importButton).toBeEnabled();
  await page.evaluate((fixture) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('whats-next-library', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('library', 'readwrite');
      tx.objectStore('library').put(fixture, 'current');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), library);
  await page.reload();
  await overview.click();

  const main = page.getByRole('main');
  const watchLater = main.getByRole('button', { name: /Watch later.*1 title/i });
  const imported = main.getByRole('button', { name: /Weekend queue.*2 titles/i });
  await expect(watchLater).toBeVisible();
  await expect(imported).toHaveCount(0);
  await expect(importButton).toBeEnabled();

  const input = main.getByRole('region', { name: 'Transfer watchlists' }).locator('input[type=file]');
  await importButton.focus();
  await page.keyboard.press('Tab');
  await expect(input).not.toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(importButton).toBeFocused();

  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Space')]);
  await chooser.setFiles({ name: 'weekend.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)) });

  const preview = page.getByRole('group', { name: 'Confirm lists import' });
  await expect(preview.getByLabel('Import destination')).toHaveValue('');
  await expect(preview.getByText('Destination: Weekend queue', { exact: true })).toBeVisible();
  await expect(preview.getByText('Titles in file order: Zulu title, Alpha title', { exact: true })).toBeVisible();
  await expect(imported).toHaveCount(0);

  await preview.getByRole('button', { name: 'Import these lists', exact: true }).click();
  await expect(watchLater).toBeVisible();
  await expect(imported).toBeVisible();
  const saved = await page.evaluate(() => new Promise<LibraryState>((resolve, reject) => {
    const request = indexedDB.open('whats-next-library', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('library', 'readonly');
      const record = tx.objectStore('library').get('current');
      record.onsuccess = () => resolve(record.result);
      record.onerror = () => reject(record.error);
      tx.oncomplete = () => db.close();
    };
  }));
  expect(saved.playlists[0]).toEqual(library.playlists[0]);
  expect(saved.playlists.find(list => list.name === 'Weekend queue')?.description).toBe('PRIVATE_LIST_DESCRIPTION');
  expect(saved.progress[alpha.id]).toEqual(library.progress[alpha.id]);
  expect(saved.watchSites).toEqual(library.watchSites);
  await imported.click();
  await expect(main.getByRole('heading', { name: 'Weekend queue', exact: true })).toBeVisible();
  await expect(importButton).toHaveCount(0);

  const downloadPromise = page.waitForEvent('download');
  await main.getByRole('button', { name: 'Export this watchlist', exact: true }).click();
  const download = await downloadPromise;
  const raw = await readFile((await download.path())!, 'utf8');
  const exported = JSON.parse(raw);
  expect(exported.format).toBe('whats-next-lists');
  expect(exported.version).toBe(1);
  expect(exported.lists).toHaveLength(1);
  expect(exported.lists[0]).toMatchObject({ name: 'Weekend queue', mediaIds: [zulu.id, alpha.id], description: '' });
  expect(exported.lists[0].id).not.toBe('watch-later');
  expect(exported.titles.map((media: Media) => media.title)).toEqual(['Zulu title', 'Alpha title']);
  expect(exported.titles.every((media: Media) => media.description === '' &&
    !('sourceUrl' in media) && !('imageUrl' in media) && !('backdropUrl' in media))).toBe(true);
  expect(raw).not.toMatch(/PRIVATE_|Unrelated title|userRating|progress|history|watchSites/);

  // Simulate the preload bridge and verify the renderer calls the lists-only path.
  // This is not a live Windows Save dialog test.
  const nativeCall = page.evaluate(() => new Promise<{
    extension: string; revision: number; automatic: boolean; purpose?: string; contents: string;
  }>((resolve) => {
    const status = { available: true, enabled: false, lastSaved: null, lastAutomatic: null, error: null, retention: 7 };
    window.whatsNextBackups = {
      status: async () => status, configure: async () => status,
      save: async ({ bytes, ...options }) => {
        resolve({ ...options, contents: new TextDecoder().decode(bytes) });
        return { outcome: 'saved', status };
      },
    };
  }));
  await main.getByRole('button', { name: 'Export this watchlist', exact: true }).click();
  const { contents, ...options } = await nativeCall;
  expect(options).toEqual({ extension: 'json', revision: 0, automatic: false, purpose: 'lists' });
  const nativeExport = JSON.parse(contents);
  expect(nativeExport.titles).toEqual(exported.titles);
  expect(nativeExport.lists).toHaveLength(1);
  expect(nativeExport.lists[0]).toMatchObject({ name: 'Weekend queue', mediaIds: [zulu.id, alpha.id], description: '' });
  expect(contents).not.toMatch(/PRIVATE_|Unrelated title|userRating|progress|history|watchSites/);
});

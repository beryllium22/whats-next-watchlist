import { manualAddButton } from './helpers/manual-add';
import { expandDisclosure } from './helpers/disclosures';
import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

const shows = [1, 2].map((id) => ({ id, name: `Audit show ${id}`, genres: [], summary: '', image: null,
  rating: { average: null }, premiered: null, status: 'Running', externals: {} }));
async function catalog(context: BrowserContext) {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*' };
    if (url.pathname === '/shows') return route.fulfill({ headers, json: shows });
    if (url.pathname === '/search/shows') return route.fulfill({ headers,
      json: shows.filter((entry) => entry.name.toLowerCase().includes((url.searchParams.get('q') ?? '').toLowerCase())).map((show) => ({ score: 1, show })) });
    const show = shows.find((entry) => `/shows/${entry.id}` === url.pathname);
    if (show) return route.fulfill({ headers, json: { ...show, _embedded: { episodes: [] } } });
    return route.fulfill({ headers, status: 404, json: {} });
  });
}
async function navigate(page: Page, label: string) {
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: label === 'My library' ? /^My library(?: \d+ titles?)?$/ : label, exact: true }).click();
}
async function addCustom(page: Page, title = 'Audit course') {
  await (await manualAddButton(page)).click();
  const dialog = page.getByRole('dialog', { name: 'Add custom title', exact: true });
  await dialog.getByLabel('Title', { exact: true }).fill(title);
  await dialog.getByRole('button', { name: 'Add to my library', exact: true }).click();
  await expect(dialog).not.toBeVisible();
}
async function openCustom(page: Page, title = 'Audit course') {
  await navigate(page, 'My library');
  await page.getByRole('button', { name: `View ${title}`, exact: true }).click();
  return page.getByRole('dialog', { name: title, exact: true });
}
async function readState(page: Page) {
  return page.evaluate(() => new Promise<{ media: Record<string, unknown>; history: unknown[] }>((resolve, reject) => {
    const open = indexedDB.open('whats-next-library', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result; const tx = db.transaction('library', 'readonly');
      const request = tx.objectStore('library').get('current');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      tx.oncomplete = () => db.close();
    };
  }));
}
async function failWrites(page: Page, fail: boolean) {
  await page.evaluate((value) => { (window as Window & { auditFailWrites?: boolean }).auditFailWrites = value; }, fail);
}
test.beforeEach(async ({ context, page }) => {
  await catalog(context);
  await context.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if ((window as Window & { auditFailWrites?: boolean }).auditFailWrites)
        throw new DOMException('Injected write failure', 'QuotaExceededError');
      return original.call(this, value, key);
    };
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'View Audit show 1', exact: true })).toBeVisible();
});

test('dirty edits survive a newer same-title update, and clean editors adopt the saved record', async ({ context, page }) => {
  await addCustom(page); const first = await openCustom(page);
  await expandDisclosure(first, 'Notes & personal rating');
  await first.getByLabel(/Notes for next time/).fill('My unsaved draft');
  const other = await context.newPage(); await other.goto('/'); const second = await openCustom(other);
  await expandDisclosure(second, 'Notes & personal rating');
  await second.getByLabel(/Notes for next time/).fill('Saved in another window');
  await second.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(second.getByText('Progress saved in every playlist.')).toBeVisible();
  await expect(first.getByText('Saved progress has changed.', { exact: true })).toBeVisible();
  await expect(first.getByLabel(/Notes for next time/)).toHaveValue('My unsaved draft');
  await expect(first.getByRole('button', { name: 'Save progress', exact: true })).toBeDisabled();
  await first.getByRole('button', { name: 'Use saved progress', exact: true }).click();
  await expect(first.getByLabel(/Notes for next time/)).toHaveValue('Saved in another window');
  await expandDisclosure(first, 'Notes & personal rating');
  await first.getByLabel(/Notes for next time/).fill('Reviewed correction');
  await first.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(first.getByText('Progress saved in every playlist.')).toBeVisible();
  await expect(second.getByLabel(/Notes for next time/)).toHaveValue('Reviewed correction');
  await other.close();
});

test('a missed cross-window notification still cannot overwrite a newer record', async ({ context, page }) => {
  await addCustom(page);
  await context.addInitScript(() => {
    Object.defineProperty(window, 'BroadcastChannel', { configurable: true, value: undefined });
    window.addEventListener('focus', (event) => event.stopImmediatePropagation(), true);
  });
  await page.reload(); const first = await openCustom(page);
  await expandDisclosure(first, 'Notes & personal rating');
  await first.getByLabel(/Notes for next time/).fill('Stale draft');
  const other = await context.newPage(); await other.goto('/'); const second = await openCustom(other);
  await expandDisclosure(second, 'Notes & personal rating');
  await second.getByLabel(/Notes for next time/).fill('Newer saved note');
  await second.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(second.getByText('Progress saved in every playlist.')).toBeVisible();
  await expect(first.getByRole('button', { name: 'Save progress', exact: true })).toBeEnabled();
  await first.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(first.getByText('Saved progress has changed.', { exact: true })).toBeVisible();
  await expect(first.getByLabel(/Notes for next time/)).toHaveValue('Stale draft');
  await first.getByRole('button', { name: 'Keep my current edits', exact: true }).click();
  await first.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(first.getByText('Progress saved in every playlist.')).toBeVisible();
  await other.reload(); const reopened = await openCustom(other);
  await expect(reopened.getByLabel(/Notes for next time/)).toHaveValue('Stale draft');
});

test('a failed first save leaves no partial title and retry preserves the draft', async ({ page }) => {
  await page.getByRole('button', { name: 'View Audit show 1', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Audit show 1', exact: true });
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByLabel('Episodes finished', { exact: false }).fill('3');
  await expandDisclosure(dialog, 'Notes & personal rating');
  await dialog.getByLabel(/Notes for next time/).fill('Keep this after failure');
  await failWrites(page, true);
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('storage is full');
  expect(Object.keys((await readState(page)).media)).toHaveLength(0);
  expect((await readState(page)).history).toHaveLength(0);
  await expect(dialog.getByLabel(/Notes for next time/)).toHaveValue('Keep this after failure');
  await failWrites(page, false);
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.')).toBeVisible();
  await expandDisclosure(dialog, 'Notes & personal rating');
  await dialog.getByLabel(/Notes for next time/).fill('A second save without reopening');
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.')).toBeVisible();
  expect(Object.keys((await readState(page)).media)).toHaveLength(1);
});

test('failed playlist deletion stays open and can be retried without losing history', async ({ page }) => {
  await addCustom(page);
  await page.getByRole('button', { name: 'Create playlist', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'New playlist', exact: true });
  await editor.getByLabel('Playlist name', { exact: true }).fill('Audit queue');
  await editor.getByRole('button', { name: 'Create playlist', exact: true }).click();
  await page.getByRole('button', { name: 'Delete playlist', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete “Audit queue”?', exact: true });
  await failWrites(page, true);
  await confirm.getByRole('button', { name: 'Delete playlist', exact: true }).click();
  await expect(confirm.getByRole('alert')).toContainText('storage is full');
  await expect(confirm).toBeVisible();
  await failWrites(page, false);
  await confirm.getByRole('button', { name: 'Delete playlist', exact: true }).click();
  await expect(confirm).not.toBeVisible();
  await navigate(page, 'My library');
  await expect(page.getByRole('button', { name: 'View Audit course', exact: true })).toBeVisible();
  expect((await readState(page)).history).toHaveLength(1);
});

test('quick-add labels use the renamed default list and work after its deletion', async ({ page }) => {
  await page.getByRole('button', { name: /^Watch later/ }).click();
  await page.getByRole('button', { name: 'Edit playlist', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit playlist', exact: true });
  await editor.getByLabel('Playlist name', { exact: true }).fill('Weekend picks');
  await editor.getByRole('button', { name: 'Save playlist', exact: true }).click();
  await expect(editor).not.toBeVisible(); await navigate(page, 'Discover');
  await page.getByRole('button', { name: 'Add Audit show 1 to Weekend picks', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Audit show 1 saved to Weekend picks.' })).toBeVisible();
  await page.getByRole('button', { name: /^Weekend picks/ }).click();
  await page.getByRole('button', { name: 'Delete playlist', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete playlist', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible(); await navigate(page, 'Discover');
  await page.getByRole('button', { name: 'Add Audit show 2 to your library', exact: true }).click();
  await navigate(page, 'My library'); await expect(page.getByTestId('media-card')).toHaveCount(2);
});

test('reverting an edit to its saved value does not trigger a discard warning', async ({ page }) => {
  await addCustom(page); const dialog = await openCustom(page);
  await expandDisclosure(dialog, 'Notes & personal rating');
  await dialog.getByLabel(/Notes for next time/).fill('Temporary');
  await expandDisclosure(dialog, 'Notes & personal rating');
  await dialog.getByLabel(/Notes for next time/).fill('');
  await page.keyboard.press('Escape'); await expect(dialog).not.toBeVisible();
});

test('adding an unsaved title to a chosen list is atomic and does not add it to another list', async ({ page }) => {
  await page.getByRole('button', { name: 'Create playlist', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'New playlist', exact: true });
  await editor.getByLabel('Playlist name', { exact: true }).fill('Only here');
  await editor.getByRole('button', { name: 'Create playlist', exact: true }).click();
  await expect(editor).not.toBeVisible(); await navigate(page, 'Discover');
  await page.getByRole('button', { name: 'View Audit show 1', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Manage playlists', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Add to playlists', exact: true });
  await failWrites(page, true);
  await picker.getByRole('checkbox', { name: 'Only here', exact: true }).click();
  await expect(picker.getByRole('alert')).toContainText('storage is full');
  expect(Object.keys((await readState(page)).media)).toHaveLength(0);
  await failWrites(page, false);
  await picker.getByRole('checkbox', { name: 'Only here', exact: true }).click();
  await expect(picker.getByRole('checkbox', { name: 'Only here', exact: true })).toBeChecked();
  await expect(picker.getByRole('checkbox', { name: 'Watch later', exact: true })).not.toBeChecked();
  expect((await readState(page)).history).toHaveLength(1);
});

test('failed duplicate linking keeps both records and remains retryable', async ({ page }) => {
  await addCustom(page, 'First record'); await addCustom(page, 'Second record');
  const detail = await openCustom(page, 'First record');
  await detail.getByRole('button', { name: 'Link a duplicate title', exact: true }).click();
  const merge = page.getByRole('dialog', { name: 'Link two records of the same title', exact: true });
  await expect(merge).toBeVisible();
  await merge.getByRole('combobox', { name: 'Duplicate title', exact: true }).selectOption({ label: 'Second record · Year unknown · custom · custom' });
  await failWrites(page, true);
  await merge.getByRole('button', { name: 'Link these records', exact: true }).click();
  await expect(merge.getByRole('alert')).toContainText('storage is full');
  expect(Object.keys((await readState(page)).media)).toHaveLength(2);
  await failWrites(page, false);
  await merge.getByRole('button', { name: 'Link these records', exact: true }).click();
  await expect(merge).not.toBeVisible();
  expect(Object.keys((await readState(page)).media)).toHaveLength(1);
  expect((await readState(page)).history).toHaveLength(3);
});

test('duplicate linking refuses to cut off valid long notes and keeps both saved records', async ({ page }) => {
  await addCustom(page, 'First record'); await addCustom(page, 'Second record');
  // Backups can contain long valid notes, even though the ordinary notes editor has a lower input limit.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('whats-next-library', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result; const tx = db.transaction('library', 'readwrite');
      const table = tx.objectStore('library'); const read = table.get('current');
      read.onsuccess = () => {
        const state = read.result as { revision: number; progress: Record<string, { notes: string }> };
        Object.values(state.progress).forEach((progress, index) => { progress.notes = (index ? 'B' : 'A').repeat(15_000); });
        table.put({ ...state, revision: state.revision + 1 }, 'current');
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }));
  await page.reload();
  const before = await readState(page);
  const detail = await openCustom(page, 'First record');
  await detail.getByRole('button', { name: 'Link a duplicate title', exact: true }).click();
  const merge = page.getByRole('dialog', { name: 'Link two records of the same title', exact: true });
  await merge.getByRole('combobox', { name: 'Duplicate title', exact: true }).selectOption({ label: 'Second record · Year unknown · custom · custom' });
  await merge.getByRole('button', { name: 'Link these records', exact: true }).click();
  await expect(merge.getByRole('alert')).toContainText('The combined notes exceed 20,000 characters');
  expect(await readState(page)).toEqual(before);
  await merge.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(detail).toBeVisible();
});

test('blank numeric drafts remain blank and Mark complete honors required validity', async ({ page }) => {
  await addCustom(page); const dialog = await openCustom(page);
  const before = await readState(page);
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  const count = dialog.getByRole('spinbutton', { name: /Episodes finished/ });
  await count.fill('');
  await dialog.getByRole('button', { name: 'Mark complete', exact: true }).click();
  await expect(count).toHaveValue('');
  expect(await count.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
  await expect(dialog.getByText('Progress saved in every playlist.')).not.toBeVisible();
  await count.fill('-1');
  await dialog.getByRole('button', { name: 'Mark complete', exact: true }).click();
  expect(await count.evaluate((el: HTMLInputElement) => el.validity.rangeUnderflow)).toBe(true);
  await expect(dialog.getByText('Progress saved in every playlist.')).not.toBeVisible();
  expect(await readState(page)).toEqual(before);
  await count.fill('3');
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByRole('spinbutton', { name: /Paused at minute/ }).fill('');
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.')).toBeVisible();
  await expect(dialog.getByRole('spinbutton', { name: /Paused at minute/ })).toHaveValue('0');
});

test('two Escape presses cannot bypass dirty-editor confirmation', async ({ page }) => {
  await addCustom(page); const dialog = await openCustom(page);
  await expandDisclosure(dialog, 'Notes & personal rating');
  await dialog.getByLabel(/Notes for next time/).fill('Keep my draft');
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('Escape');
    expect(await page.locator('dialog').evaluate((el: HTMLDialogElement) => el.open)).toBe(true);
    await expect(dialog.getByRole('button', { name: 'Discard changes', exact: true })).toBeVisible();
  }
  await expect(dialog.getByLabel(/Notes for next time/)).toHaveValue('Keep my draft');
  await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
  await expect(page.getByRole('button', { name: 'View Audit course', exact: true })).toBeFocused();
});

test('inside-to-backdrop drags do not close dialogs but genuine backdrop clicks do', async ({ page }) => {
  await addCustom(page); const dialog = await openCustom(page);
  const box = await dialog.boundingBox(); expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + 25);
  await page.mouse.down(); await page.mouse.move(2, 2); await page.mouse.up();
  await expect(dialog).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(dialog).not.toBeVisible();
});

test('completed zero counts and movie runtime progress render without changing stored counts', async ({ page }, testInfo) => {
  await addCustom(page); await openCustom(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('whats-next-library', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result; const tx = db.transaction('library', 'readwrite'); const store = tx.objectStore('library');
      const request = store.get('current');
      request.onsuccess = () => {
        const state = request.result; const id = Object.keys(state.media)[0];
        const base = { status: 'completed', episodesWatched: 0, season: 1, episode: 1, positionMinutes: 0, notes: '', userRating: null, updatedAt: new Date().toISOString(), completedAt: new Date().toISOString() };
        state.media[id].totalEpisodes = 12; state.progress[id] = base;
        for (const known of [true, false]) {
          const movieId = known ? 'tmdb:movie:9901' : 'tmdb:movie:9902';
          state.media[movieId] = { id: movieId, provider: 'tmdb', providerId: known ? '9901' : '9902', title: known ? 'Known runtime film' : 'Unknown runtime film', description: '', genres: [], kind: 'movie', ...(known ? { runtimeMinutes: 84 } : {}) };
          state.progress[movieId] = { ...base, status: 'watching', positionMinutes: 42, completedAt: null };
        }
        store.put(state, 'current');
      };
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error);
    };
  }));
  await page.reload(); await navigate(page, 'My library');
  const done = page.getByTestId('media-card').filter({ hasText: 'Audit course' });
  await expect(done.getByText('Finished', { exact: true })).toBeVisible();
  await expect(done.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  const known = page.getByTestId('media-card').filter({ has: page.getByRole('button', { name: 'View Known runtime film', exact: true }) });
  await expect(known.getByText('Paused at 42 min', { exact: true })).toBeVisible();
  await expect(known.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  const unknown = page.getByTestId('media-card').filter({ has: page.getByRole('button', { name: 'View Unknown runtime film', exact: true }) });
  await expect(unknown.getByText('Paused at 42 min', { exact: true })).toBeVisible();
  await expect(unknown.getByRole('progressbar')).toHaveCount(0);
  const state = await readState(page) as unknown as { progress: Record<string, { status: string; episodesWatched: number }> };
  expect(Object.values(state.progress).find((p) => p.status === 'completed')?.episodesWatched).toBe(0);
  await page.screenshot({ path: testInfo.outputPath('correctness-progress-after.png'), fullPage: true });
});

test('keeping a progress draft preserves a newer edit to a different field', async ({ context, page }) => {
  await addCustom(page);
  const first = await openCustom(page);
  await expandDisclosure(first, 'Adjust count & bookmark');
  await expandDisclosure(first, 'Notes & personal rating');
  const count = first.getByRole('spinbutton', { name: 'Episodes finished' });
  await count.fill('3');

  const other = await context.newPage();
  await other.goto('/');
  const second = await openCustom(other);
  await expandDisclosure(second, 'Notes & personal rating');
  await second.getByLabel(/Notes for next time/).fill('Keep the other window’s note');
  await second.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(first.getByText('Saved progress has changed.', { exact: true })).toBeVisible();
  await first.getByRole('button', { name: 'Keep my current edits', exact: true }).click();
  await expect(count).toHaveValue('3');
  await expect(first.getByLabel(/Notes for next time/)).toHaveValue('Keep the other window’s note');
  await first.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(first.getByText('Progress saved in every playlist.')).toBeVisible();
  await other.reload();
  const reopened = await openCustom(other);
  await expandDisclosure(reopened, 'Notes & personal rating');
  await expect(reopened.getByLabel(/Notes for next time/)).toHaveValue('Keep the other window’s note');
  await expect(reopened.getByText(/^3 episodes finished/)).toBeVisible();
});

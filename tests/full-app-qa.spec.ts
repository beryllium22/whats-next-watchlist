import { openRandomPick } from './helpers/random-pick';
import { settingsCategory } from './helpers/settings';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const shows = [
  { id: 701, name: 'Atlas Story', genres: ['Drama'], rating: { average: 6 } },
  { id: 702, name: 'Beacon Story', genres: ['Anime'], rating: { average: 9 } },
  { id: 703, name: 'Cedar Story', genres: ['Comedy'], rating: { average: 7 } },
].map((show) => ({ ...show, summary: '<p>A deterministic QA title.</p>', image: null, premiered: '2022-01-01', status: 'Ended', externals: {} }));
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: name === 'My library' ? /^My library(?: \d+ titles?)?$/ : name, exact: true }).click();
const cards = (page: Page) => page.getByTestId('media-card');
const titles = (page: Page) => cards(page).locator('.title-button');
async function saveStatus(page: Page, title: string, status: string) {
  await page.getByRole('button', { name: `View ${title}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  await dialog.getByRole('combobox', { name: 'Watch status', exact: true }).selectOption(status);
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
}
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', async (route) => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*' };
    if (url.pathname === '/shows') return route.fulfill({ headers, json: shows });
    if (url.pathname === '/search/shows') return route.fulfill({ headers, json: shows.filter((show) => show.name.toLowerCase().includes((url.searchParams.get('q') ?? '').toLowerCase())).map((show) => ({ score: 1, show })) });
    const show = shows.find((entry) => url.pathname === `/shows/${entry.id}`);
    return show ? route.fulfill({ headers, json: { ...show, _embedded: { episodes: [] } } }) : route.fulfill({ headers, status: 404, json: {} });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(cards(page)).toHaveCount(3);
  for (const show of shows) {
    await page.getByRole('button', { name: `Add ${show.name} to Watch later`, exact: true }).click();
    await expect(page.getByRole('button', { name: `Manage playlists for ${show.name}`, exact: true })).toBeVisible();
  }
});

test('playlist edits and ordering survive reload; removing a membership preserves the library', async ({ page }) => {
  await nav(page, 'Playlists');
  await page.locator('.playlist-card').filter({ hasText: 'Watch later' }).click();
  await expect(titles(page)).toHaveText(['Atlas Story', 'Beacon Story', 'Cedar Story']);
  await page.getByRole('button', { name: 'Earlier, Cedar Story', exact: true }).click();
  await expect(titles(page)).toHaveText(['Atlas Story', 'Cedar Story', 'Beacon Story']);
  await page.getByRole('button', { name: 'Edit playlist', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit playlist', exact: true });
  await editor.getByLabel('Playlist name', { exact: true }).fill('Our weekend');
  await editor.getByRole('textbox', { name: 'Description', exact: true }).fill('Stories to share.');
  await editor.getByRole('button', { name: 'Mint', exact: true }).click();
  await editor.getByRole('button', { name: 'Save playlist', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('heading', { name: 'Our weekend', exact: true })).toBeVisible();
  await expect(page.getByText('Stories to share.', { exact: true })).toBeVisible();
  await page.reload();
  await nav(page, 'Playlists');
  await page.locator('.playlist-card').filter({ hasText: 'Our weekend' }).click();
  await expect(titles(page)).toHaveText(['Atlas Story', 'Cedar Story', 'Beacon Story']);
  await page.getByRole('button', { name: 'Manage playlists for Cedar Story', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Add to playlists', exact: true });
  await picker.getByRole('checkbox', { name: 'Our weekend', exact: true }).click();
  await expect(picker.getByText('Removed from Our weekend. Watch history is unchanged.', { exact: true })).toBeVisible();
  await picker.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(titles(page)).toHaveText(['Atlas Story', 'Beacon Story']);
  await nav(page, 'My library');
  await expect(page.getByLabel('Sort saved titles', { exact: true })).toHaveValue('recent');
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'View Cedar Story', exact: true })).toBeVisible();
});

test('saved filters and sorting recover from empty results; shuffle excludes finished and dropped titles', async ({ page }) => {
  await nav(page, 'My library');
  await saveStatus(page, 'Atlas Story', 'completed');
  await saveStatus(page, 'Beacon Story', 'dropped');
  await page.getByLabel('Sort saved titles', { exact: true }).selectOption('rating');
  await expect(titles(page)).toHaveText(['Beacon Story', 'Cedar Story', 'Atlas Story']);
  await page.getByLabel('Filter watch status', { exact: true }).selectOption('completed');
  await expect(titles(page)).toHaveText(['Atlas Story']);
  await page.getByRole('searchbox', { name: 'Search saved titles', exact: true }).fill('not present');
  await expect(page.getByRole('heading', { name: 'Nothing matches these filters', exact: true })).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search saved titles', exact: true }).clear();
  await page.getByLabel('Filter watch status', { exact: true }).selectOption('all');
  await expect(cards(page)).toHaveCount(3);
  await openRandomPick(page);
  const picker = page.getByRole('dialog', { name: 'Random pick', exact: true });
  await expect(picker).toContainText('Picking from your saved titles.');
  await expect(picker.getByRole('heading', { name: 'Cedar Story', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Random pick', exact: true })).toBeFocused();
});

test('completion updates history and milestones, and reopening history shows the latest saved progress', async ({ page }) => {
  await nav(page, 'My library');
  await saveStatus(page, 'Atlas Story', 'completed');
  await nav(page, 'Watch history');
  const row = page.locator('.history-row').filter({ hasText: 'Atlas Story' }).filter({ hasText: 'Marked complete' });
  await expect(row).toHaveCount(1);
  await row.click();
  const detail = page.getByRole('dialog', { name: 'Atlas Story', exact: true });
  await expect(detail.getByRole('combobox', { name: 'Watch status', exact: true })).toHaveValue('completed');
  await detail.getByText('Notes & personal rating', { exact: true }).click();
  await detail.getByRole('textbox', { name: 'Notes for next time optional', exact: true }).fill('A finished favorite.');
  await detail.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(detail.getByText('Progress saved in every playlist.', { exact: true })).toBeVisible();
  await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await nav(page, 'Milestones');
  const badge = page.locator('.achievement-card').filter({ has: page.getByRole('heading', { name: 'Roll the credits', exact: true }) });
  await expect(badge).toHaveClass(/unlocked/);
  await expect(badge).toContainText('Unlocked');
  await page.reload();
  await nav(page, 'Milestones');
  await expect(badge).toHaveClass(/unlocked/);
  await nav(page, 'Watch history');
  await page.locator('.history-row').filter({ hasText: 'Atlas Story' }).first().click();
  await page.getByRole('dialog').getByText('Notes & personal rating', { exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Notes for next time optional', exact: true })).toHaveValue('A finished favorite.');
});

test('a damaged local database can be recovered from a valid backup through settings', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(settings, 'Backup');
  const downloading = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Export backup', exact: true }).click();
  const stream = await (await downloading).createReadStream();
  if (!stream) throw new Error('Backup stream unavailable.');
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const backup = Buffer.concat(chunks);
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('whats-next-library', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('library', 'readwrite');
      tx.objectStore('library').put({ version: 1, revision: 0, media: 'damaged fixture' }, 'current');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Let’s get your library open', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsCategory(settings, 'Backup');
  await settings.getByLabel('Import backup file', { exact: true }).setInputFiles({ name: 'recovery.json', mimeType: 'application/json', buffer: backup });
  await settings.getByRole('button', { name: 'Replace from backup', exact: true }).click();
  await expect(settings.getByText('Your library was restored.', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await nav(page, 'My library');
  await expect(cards(page)).toHaveCount(3);
  await page.reload();
  await nav(page, 'My library');
  await expect(cards(page)).toHaveCount(3);
});

import { expect, test } from '@playwright/test';
import { initialState } from '../src/core/model';
import { settingsRecovery } from './helpers/settings';
const document = () => ({ format: 'whats-next-lists', version: 1, exportedAt: '2026-11-02T00:00:00Z', titles: [{ id: 'tvmaze:8', provider: 'tvmaze', providerId: '8', kind: 'tv', title: 'Imported story', description: '', genres: [] }], lists: [{ ...initialState().playlists[0], id: 'imported', name: 'Incoming list', mediaIds: ['tvmaze:8'] }] });
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', route => route.fulfill({ json: [], headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/'); await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsRecovery(page.getByRole('dialog', { name: 'Settings', exact: true }));
});
test('lists download is an honestly scoped JSON file, not a full-backup receipt', async ({ page }) => {
  const section = page.getByRole('region', { name: 'Transfer watchlists' });
  await expect(section).toContainText('does not include watched progress'); await expect(section).toContainText('currently contain no titles');
  const pending = page.waitForEvent('download'); await section.getByRole('button', { name: 'Export lists', exact: true }).click();
  const download = await pending; expect(download.suggestedFilename()).toMatch(/^whats-next-lists-.*\.json$/);
  const stream = await download.createReadStream(); const chunks: Buffer[] = []; for await (const chunk of stream!) chunks.push(chunk);
  const doc = JSON.parse(Buffer.concat(chunks).toString()); expect(doc.format).toBe('whats-next-lists'); expect(doc).not.toHaveProperty('history');
  await expect(page.getByText('No confirmed file backup recorded on this device.')).toBeVisible();
});
test('the visible Settings import button is the only keyboard stop for its picker', async ({ page }) => {
  const section = page.getByRole('region', { name: 'Transfer watchlists' });
  const button = section.getByRole('button', { name: 'Import lists', exact: true });
  const input = section.locator('input[type=file]');
  await expect(button).toBeEnabled();
  await button.focus();
  await page.keyboard.press('Tab');
  await expect(input).not.toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button).toBeFocused();

  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
  await chooser.setFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"wrong"}') });
  await expect(section.getByRole('alert')).toContainText('unsupported format');
  await expect(section.getByRole('group', { name: 'Confirm lists import' })).toHaveCount(0);
});
test('preview cancel is focused; merge is explicit and repeat import does not duplicate', async ({ page }, testInfo) => {
  const section = page.getByRole('region', { name: 'Transfer watchlists' });
  const upload = () => section.getByLabel('Import lists file').setInputFiles({ name: 'lists.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document())) });
  await upload(); const preview = section.getByRole('group', { name: 'Confirm lists import' });
  await expect(preview).toContainText('1 new titles, 1 new lists'); await expect(preview.getByRole('button', { name: 'Cancel lists import' })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('lists-import-preview.png'), fullPage: true });
  await preview.getByRole('button', { name: 'Cancel lists import' }).click(); await expect(preview).toHaveCount(0);
  await expect(section.getByRole('button', { name: 'Import lists', exact: true })).toBeFocused();
  await upload(); await preview.getByRole('button', { name: 'Import these lists' }).click();
  await expect(section).toContainText('Lists imported. Existing progress and history were kept.');
  await upload(); await expect(preview).toContainText('0 new titles, 0 new lists, and 0 new list memberships');
});
test('malformed lists are rejected without preview and native cancel never claims backup success', async ({ page }) => {
  const section = page.getByRole('region', { name: 'Transfer watchlists' });
  await section.getByLabel('Import lists file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"wrong"}') });
  await expect(section.getByRole('alert')).toContainText('unsupported format'); await expect(section.getByRole('group')).toHaveCount(0);
  await page.evaluate(() => {
    const status = { available: true, enabled: false, lastSaved: null, lastAutomatic: null, error: null, retention: 7 };
    window.whatsNextBackups = { status: async () => status, configure: async () => status, save: async request => {
      if (request.purpose !== 'lists' || request.automatic) throw new Error('wrong purpose'); return { outcome: 'canceled', status };
    } };
  });
  await section.getByRole('button', { name: 'Export lists' }).click(); await expect(section).toContainText('Save canceled. No lists file was saved.');
  await expect(page.getByText('No confirmed file backup recorded on this device.')).toBeVisible();
});

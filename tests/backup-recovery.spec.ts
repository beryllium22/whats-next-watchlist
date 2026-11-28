import { expect, test } from '@playwright/test';
import { initialState } from '../src/core/model';
import { settingsRecovery } from './helpers/settings';

test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', r => r.fulfill({ json: [], headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsRecovery(page.getByRole('dialog', { name: 'Settings', exact: true }));
});
test('browser backup confidence distinguishes download request from confirmed file save', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog.getByText('No confirmed file backup recorded on this device.')).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export backup', exact: true }).click(); await download;
  await expect(dialog.getByText('Backup download started. Check your downloads to confirm the file was saved.')).toBeVisible();
  await expect(dialog.getByText('No confirmed file backup recorded on this device.')).toBeVisible();
});
test('native adapter canceled export never displays a success receipt (browser contract test)', async ({ page }) => {
  await page.evaluate(() => {
    const status = { available: true, enabled: false, lastSaved: null, lastAutomatic: null, error: null, retention: 7 };
    window.whatsNextBackups = { status: async () => status, configure: async enabled => ({ ...status, enabled }), save: async () => ({ outcome: 'canceled', status }) };
  });
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('button', { name: 'Export backup', exact: true }).click();
  await expect(dialog.getByText('Save canceled. No new backup file was saved.')).toBeVisible();
  await expect(dialog.getByText('No confirmed file backup recorded on this device.')).toBeVisible();
});
test('restore preview shows incoming counts and cancel preserves current library', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const backup = initialState(); backup.playlists[0].name = 'Incoming list';
  await dialog.getByLabel('Import backup file', { exact: true }).setInputFiles({ name: 'preview.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  const confirmation = dialog.getByRole('group', { name: 'Confirm backup replacement' });
  await expect(confirmation).toContainText('0 titles, 1 playlist, and 0 history records');
  await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByText('Incoming list', { exact: true })).toHaveCount(0);
});

test('native save phase does not offer an ineffective renderer cancel button', async ({ page }) => {
  await page.evaluate(() => {
    const status = { available: true, enabled: false, lastSaved: null, lastAutomatic: null, error: null, retention: 7 };
    window.whatsNextBackups = { status: async () => status, configure: async enabled => ({ ...status, enabled }),
      save: () => new Promise(resolve => { Object.assign(window, { finishBackup: () => resolve({ outcome: 'canceled', status }) }); }) };
  });
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('button', { name: 'Export backup', exact: true }).click();
  await expect(dialog.getByText('Use Cancel in the save dialog to cancel. Once confirmed, the file write cannot be canceled.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel backup operation', exact: true })).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { finishBackup: () => void }).finishBackup());
  await expect(dialog.getByText('Save canceled. No new backup file was saved.')).toBeVisible();
});

async function delayedPreferenceBridge(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    let status = { available: true, enabled: false, lastSaved: null, lastAutomatic: null, error: null, retention: 7 };
    let calls = 0;
    window.whatsNextBackups = { status: async () => status, save: async () => ({ outcome: 'canceled', status }),
      configure: enabled => new Promise((resolve, reject) => {
        calls++;
        Object.assign(window, { backupPreferenceCalls: calls, settleBackupPreference: (succeeded: boolean) => {
          if (succeeded) { status = { ...status, enabled }; resolve(status); }
          else reject(new Error('The backup preference could not be saved.'));
        } });
      }) };
  });
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsRecovery(dialog);
  return dialog.getByRole('checkbox', { name: /Automatic local backups/ });
}

test('automatic backup preference reacts immediately to native checkbox input and guards repeated toggles', async ({ page }) => {
  const toggle = await delayedPreferenceBridge(page);
  await toggle.check();
  await expect(toggle).toBeChecked(); await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Space');
  await expect(toggle).toBeChecked();
  expect(await page.evaluate(() => (window as unknown as { backupPreferenceCalls: number }).backupPreferenceCalls)).toBe(1);
  await page.evaluate(() => (window as unknown as { settleBackupPreference: (ok: boolean) => void }).settleBackupPreference(true));
  await expect(toggle).toHaveAttribute('aria-disabled', 'false');
  await expect(toggle).toBeChecked(); await expect(toggle).toBeFocused();
  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
  await page.evaluate(() => (window as unknown as { settleBackupPreference: (ok: boolean) => void }).settleBackupPreference(true));
  await expect(toggle).toHaveAttribute('aria-disabled', 'false');
  await expect(toggle).not.toBeChecked();
});

test('failed automatic backup preference rolls back the checkbox without losing focus', async ({ page }) => {
  const toggle = await delayedPreferenceBridge(page);
  await toggle.check(); await expect(toggle).toBeChecked();
  await page.evaluate(() => (window as unknown as { settleBackupPreference: (ok: boolean) => void }).settleBackupPreference(false));
  await expect(toggle).not.toBeChecked(); await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-disabled', 'false');
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('alert')).toContainText('preference could not be saved');
});

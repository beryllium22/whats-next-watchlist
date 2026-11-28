import { settingsCategory, settingsRecovery } from './helpers/settings';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [], headers: { 'access-control-allow-origin': '*' } }));
  await context.route('https://api.themoviedb.org/**', (route) => route.abort());
  await page.goto('/');
  await page.locator('.catalog-getting-started > summary').click();
});

test('get-started panel creates a named playlist without adding unrelated titles', async ({ page }) => {
  const welcome = page.getByRole('region', { name: 'Get started', exact: true });
  await expect(welcome).toBeVisible();
  await welcome.getByRole('button', { name: 'Create a playlist', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'New playlist', exact: true });
  await expect(editor.getByLabel('Playlist name', { exact: true })).toBeFocused();
  await editor.getByLabel('Playlist name', { exact: true }).fill('Friday favorites');
  await editor.getByRole('button', { name: 'Create playlist', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('heading', { name: 'Friday favorites', exact: true })).toBeVisible();
  await expect(page.locator('.media-card')).toHaveCount(0);
});

test('settings identifies the version, browser storage and uniquely named backup exports', async ({ page }) => {
  await page.getByRole('button', { name: 'Import lists / move library', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(settings.getByRole('heading', { name: 'Keep your library', exact: true })).toBeVisible();
  await settingsCategory(settings, 'About');
  await expect(settings.getByText(`Version ${version}`, { exact: true })).toBeVisible();
  await expect(settings.getByText(/Whats Next.exe|Press Alt/)).toHaveCount(0);
  await settingsRecovery(settings);
  await expect(settings.getByText(/stored in this browser profile/)).toBeVisible();
  await expect(settings.getByText(/Keep a backup outside the app folder too/)).toBeVisible();
  const exportButton = settings.getByRole('button', { name: 'Export backup', exact: true });
  const first = page.waitForEvent('download'); await exportButton.click(); const one = await first;
  const second = page.waitForEvent('download'); await exportButton.click(); const two = await second;
  expect(one.suggestedFilename()).toMatch(/^whats-next-backup-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.json$/);
  expect(two.suggestedFilename()).not.toBe(one.suggestedFilename());
});

test('release onboarding fits narrow screens in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 844 });
  const welcome = page.getByRole('region', { name: 'Get started', exact: true });
  await expect(welcome).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(760);
  await welcome.getByRole('button', { name: 'Import lists / move library', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(settings.getByRole('heading', { name: 'Keep your library', exact: true })).toBeVisible();
  await settingsCategory(settings, 'Appearance');
  await settings.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('light');
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(760);
  await page.screenshot({ path: 'test-results/release-welcome-small-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: 'test-results/release-welcome-desktop.png', fullPage: true });
});

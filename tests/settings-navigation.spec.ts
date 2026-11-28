import { initialState } from '../src/core/model';
import { expect, test } from '@playwright/test';
import { settingsCategory, settingsRecovery } from './helpers/settings';

const categories = ['Appearance', 'Watch sites', 'Catalogs & ratings', 'Files & portability', 'About'];
test.beforeEach(async ({ page, context }) => {
  await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [] }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const close = dialog.getByRole('button', { name: 'Close dialog', exact: true });
  await expect(close).toBeFocused();
  expect(await page.evaluate(() => {
    const background = document.querySelector<HTMLElement>('.skip-link');
    background?.focus();
    return Boolean(background) && document.activeElement !== background && !!document.querySelector('dialog:modal');
  })).toBe(true);
  await expect(close).toBeFocused();
});

test('settings categories are keyboard operable and preserve unsaved site and session-token drafts', async ({ page }, testInfo) => {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const navigation = dialog.getByRole('navigation', { name: 'Settings categories' });
  await expect(navigation.getByRole('button')).toHaveCount(5);
  const sites = navigation.getByRole('button', { name: 'Watch sites', exact: true });
  await sites.focus();
  await page.keyboard.press('Enter');
  await expect(sites).toHaveAttribute('aria-current', 'page');
  await dialog.getByRole('button', { name: 'Add watch site', exact: true }).click();
  await dialog.getByLabel('Site name', { exact: true }).fill('Unsaved site');
  await settingsCategory(dialog, 'Catalogs & ratings');
  await dialog.getByLabel(/TMDB API Read Access Token/).fill('draft-not-a-real-token');
  await settingsCategory(dialog, 'Watch sites');
  await expect(dialog.getByLabel('Site name', { exact: true })).toHaveValue('Unsaved site');
  await settingsCategory(dialog, 'Catalogs & ratings');
  await expect(dialog.getByLabel(/TMDB API Read Access Token/)).toHaveValue('draft-not-a-real-token');
  await dialog.getByRole('button', { name: 'Connect TMDB', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Token set for this session');
  await settingsRecovery(dialog);
  // Category-specific feedback must not leak; Backup may show its own reminder.
  await expect(dialog.getByRole('status').filter({ hasText: 'Token set for this session' })).toHaveCount(0);
  await expect(dialog.getByText('Token set for this session', { exact: false })).toBeHidden();
  await settingsCategory(dialog, 'Appearance');
  await page.screenshot({ path: testInfo.outputPath('settings-desktop.png'), fullPage: false });
});

test('narrow and zoom-equivalent settings use a full-width category selector without overflow', async ({ page }, testInfo) => {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  // 320 CSS pixels is the reflow width of a 1280px viewport at 400% browser zoom.
  for (const width of [640, 320]) {
    await page.setViewportSize({ width, height: 450 });
    const selector = dialog.getByLabel('Settings category', { exact: true });
    await expect(selector).toBeVisible();
    await expect(selector).toHaveAccessibleName('Settings category');
    await expect(dialog.getByRole('navigation')).toBeHidden();
    await selector.focus();
    await expect(selector).toBeFocused();
    for (const category of categories) {
      await selector.selectOption(category);
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await selector.focus();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('link', { name: 'TVmaze', exact: true })).toBeFocused();
    await settingsCategory(dialog, 'Appearance');
    await page.screenshot({ path: testInfo.outputPath(`settings-${width}.png`), fullPage: false });
  }
});

test('backup confirmation focuses Cancel and cannot be hidden by category navigation', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsRecovery(dialog);
  await dialog.getByLabel('Import backup file', { exact: true }).setInputFiles({ name: 'example.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(initialState())) });
  const confirmation = dialog.getByRole('group', { name: 'Confirm backup replacement' });
  await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  for (const category of categories) await expect(dialog.getByRole('navigation').getByRole('button', { name: category === 'Catalogs & ratings' ? 'Catalogs' : category === 'Files & portability' ? 'Files' : category, exact: true })).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect(confirmation).toHaveCount(0);
  await settingsCategory(dialog, 'About');
  await expect(dialog.getByRole('heading', { name: 'About Whats Next' })).toBeVisible();
  await expect(dialog.getByText(/Whats Next.exe|Press Alt/)).toHaveCount(0);
});

test('contextual settings entry opens the requested task rather than Appearance', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('.catalog-getting-started > summary').click();
  await page.getByRole('button', { name: 'Import lists / move library', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Keep your library', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Continue watching', exact: true }).click();
  await page.getByRole('button', { name: 'Manage watch sites', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Watch sites', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Add watch site', exact: true })).toBeVisible();
});

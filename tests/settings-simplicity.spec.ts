import { expect, test } from '@playwright/test';
import { navigate } from './helpers/navigation';
import { settingsCategory } from './helpers/settings';

test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', route => route.fulfill({ json: [] }));
  await page.goto('/');
});
for (const width of [1440, 760]) test(`everyday settings are concise and persist at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await navigate(page, 'Settings');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog.getByLabel('Theme', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Poster size', { exact: true })).toBeVisible();
  await dialog.getByLabel('Accent color', { exact: true }).selectOption('mint');
  await dialog.getByRole('checkbox', { name: /Reduce motion/ }).check();
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'mint');
  await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath(`settings-reworked-${width}.png`), fullPage: false });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'mint');
  await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');
});

test('optional provider setup is disclosed, keyboard reachable and session-only', async ({ page }, info) => {
  await navigate(page, 'Settings');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: 'Catalogs', exact: true }).click();
  await expect(dialog.getByLabel(/TMDB API Read Access Token/)).toBeHidden();
  const setup = dialog.locator('.catalog-setup > summary');
  await setup.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByLabel(/TMDB API Read Access Token/)).toBeVisible();
  await dialog.getByLabel(/TMDB API Read Access Token/).fill('fixture-session-only');
  await dialog.getByRole('button', { name: 'Connect TMDB', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Token set for this session');
  await page.screenshot({ path: info.outputPath('settings-provider-disclosure.png'), fullPage: false });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await navigate(page, 'Settings');
  await settingsCategory(dialog, 'Catalogs & ratings');
  await expect(dialog.getByLabel(/TMDB API Read Access Token/)).toHaveValue('');
});

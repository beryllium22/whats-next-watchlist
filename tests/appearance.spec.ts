import { expect, test } from '@playwright/test';

test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [] }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
});

test('appearance preferences save, follow the device and reset without changing sound', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await page.screenshot({ path: 'test-results/appearance-default.png', fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });
  await dialog.getByLabel('Theme', { exact: true }).selectOption('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await dialog.getByLabel('Accent color', { exact: true }).selectOption('mint');
  await dialog.getByLabel('Poster size', { exact: true }).selectOption('large');
  await dialog.getByLabel('Reduce motion', { exact: false }).check();
  await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');
  await expect(page.locator('.app')).toHaveClass(/large-posters/);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'mint');
  await expect(page.locator('.app')).toHaveClass(/large-posters/);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await dialog.locator('.milestone-effects > summary').click();
  await dialog.getByLabel('Achievement sound', { exact: false }).check();
  await dialog.getByRole('button', { name: 'Reset appearance' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'violet');
  await expect(dialog.getByLabel('Achievement sound', { exact: false })).toBeChecked();
  await expect(dialog.getByLabel('Poster size', { exact: true })).toHaveValue('medium');
});

test('all accents work in both themes and appearance controls fit a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 844 });
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  for (const theme of ['dark', 'light']) {
    await dialog.getByLabel('Theme', { exact: true }).selectOption(theme);
    for (const accent of ['violet', 'mint', 'blue', 'rose', 'amber']) {
      await dialog.getByLabel('Accent color', { exact: true }).selectOption(accent);
      await expect(page.locator('html')).toHaveAttribute('data-accent', accent);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(760);
      if (theme === 'light') {
        const contrast = await page.evaluate(() => {
          const root = getComputedStyle(document.documentElement);
          const luminance = (hex: string) => {
            const rgb = hex.trim().slice(1).match(/../g)!.map((v) => parseInt(v, 16) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
            return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
          };
          return 1.05 / (luminance(root.getPropertyValue('--accent')) + 0.05);
        });
        expect(contrast).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
  await page.screenshot({ path: 'test-results/appearance-small-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: 'test-results/appearance-desktop.png', fullPage: true });
});

test('OLED mode uses true-black surfaces, preserves full-brightness artwork and retains readable focus', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByLabel('Theme', { exact: true }).selectOption('oled');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'oled');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(dialog).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(dialog.getByText(/cannot prevent burn-in/)).toBeVisible();
  const theme = dialog.getByLabel('Theme', { exact: true });
  await theme.focus();
  await expect(theme).toBeFocused();
  expect(await theme.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe('none');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'oled');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'oled');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.screenshot({ path: 'test-results/appearance-oled.png', fullPage: true });
});

test('OLED leaves catalog artwork at full brightness', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByLabel('Theme', { exact: true }).selectOption('oled');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'oled');
  await page.route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [{
    id: 123, name: 'OLED artwork', genres: [], rating: { average: 8 },
    image: { medium: 'https://static.tvmaze.com/uploads/images/appearance.png' },
  }] }));
  await page.route('https://static.tvmaze.com/uploads/images/appearance.png', (route) => route.fulfill({
    contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.reload();
  const artwork = page.getByRole('button', { name: 'View OLED artwork', exact: true }).locator('img');
  await expect(artwork).toBeVisible();
  await expect(artwork).toHaveCSS('filter', 'none');
  await expect(artwork).toHaveCSS('opacity', '1');
});

test('failed preference saves roll back the optimistic control and show an error', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = function () {
      throw new DOMException('Injected write failure', 'QuotaExceededError');
    };
  });
  const motion = dialog.getByLabel('Reduce motion', { exact: false });
  await motion.click();
  await expect(dialog.getByRole('alert')).toContainText('could not save this change because storage is full');
  await expect(motion).not.toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'false');
});

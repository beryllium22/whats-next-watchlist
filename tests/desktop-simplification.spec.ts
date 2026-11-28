import { expect, test } from '@playwright/test';
import { navigate } from './helpers/navigation';

const names = ['Adventure story', 'Fantasy worlds', 'A little comedy', 'Mystery nights', 'Across the stars', 'A family tale', 'New beginnings', 'City stories', 'The long journey', 'Another chapter', 'Hidden places', 'Time to explore'];
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', route => {
    const n = Number(new URL(route.request().url()).searchParams.get('page'));
    return n ? route.fulfill({ status: 404 }) : route.fulfill({ json: names.map((name, index) => ({
      id: 7000 + index, name, genres: ['Adventure', 'Fantasy', 'Magic'], type: 'Scripted',
      rating: { average: 8 }, premiered: '2026-01-01', image: null,
    })) });
  });
  await page.goto('/');
});
for (const width of [1440, 760]) test(`desktop catalog starts with titles and exposes explicit categories at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  const first = page.getByTestId('media-card').first();
  await expect(first).toBeVisible();
  await expect(page.locator('.hero')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Categories', exact: true })).toBeInViewport();
  const box = await first.boundingBox();
  expect(box!.y).toBeLessThan(width === 1440 ? 360 : 440);
  await page.screenshot({ path: info.outputPath(`desktop-browse-${width}.png`), fullPage: false });
  const trigger = page.getByRole('button', { name: /^Categories(?: ·|$)/ });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const picker = page.getByRole('group', { name: 'Catalog categories', exact: true });
  await picker.getByRole('checkbox', { name: 'Adventure', exact: true }).check();
  await picker.getByRole('checkbox', { name: 'Fantasy', exact: true }).check();
  await picker.getByRole('button', { name: /^Show more categories/ }).click();
  await picker.getByRole('checkbox', { name: 'Magic', exact: true }).check();
  await picker.getByRole('combobox', { name: 'Catalog categories matching', exact: true }).selectOption('all');
  await picker.getByRole('button', { name: 'Show fewer categories', exact: true }).click();
  await page.screenshot({ path: info.outputPath(`desktop-categories-open-${width}.png`), fullPage: false });
  await trigger.click();
  await expect(trigger).toHaveAccessibleName('Categories · 3 selected');
  await expect(page.locator('.category-filter-bar').getByText('Match all', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath(`desktop-categories-selected-${width}.png`), fullPage: false });
  await page.getByRole('button', { name: 'Remove category Magic', exact: true }).click();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAccessibleName('Categories · 2 selected');
  await trigger.click();
  await expect(picker.getByRole('checkbox', { name: 'Adventure', exact: true })).toBeChecked();
  await expect(picker.getByRole('checkbox', { name: 'Fantasy', exact: true })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

test('milestone effects are intentional, preserve values and remain keyboard accessible', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await navigate(page, 'Settings');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog.getByRole('checkbox', { name: /Reduce motion/ })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /Achievement sound/ })).toBeHidden();
  await page.screenshot({ path: info.outputPath('desktop-settings-simple-1440.png'), fullPage: false });
  const effects = dialog.locator('.milestone-effects > summary');
  await effects.focus();
  await page.keyboard.press('Enter');
  await dialog.getByRole('checkbox', { name: /Celebrate milestones/ }).uncheck();
  await dialog.getByRole('checkbox', { name: /Achievement sound/ }).check();
  await effects.click();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await navigate(page, 'Settings');
  await effects.click();
  await expect(dialog.getByRole('checkbox', { name: /Celebrate milestones/ })).not.toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: /Achievement sound/ })).toBeChecked();
});

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
const shows = [
  { id: 1, name: 'Saved Drama', genres: ['Drama'] },
  { id: 2, name: 'Saved Comedy', genres: ['Comedy'] },
].map((s) => ({
  ...s,
  type: 'Scripted',
  language: 'English',
  runtime: 25,
  summary: '<p>Sample show.</p>',
  image: null,
  rating: { average: 8 },
  premiered: '2020-01-01',
  status: 'Running',
}));
async function nav(page: Page, name: string) {
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', {
      name: name === 'My library' ? /^My library(?: \d+ titles?)?$/ : name,
      exact: true,
    })
    .click();
}
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) =>
    Number(new URL(route.request().url()).searchParams.get('page')) > 0
      ? route.fulfill({ status: 404 })
      : route.fulfill({
          headers: { 'access-control-allow-origin': '*' },
          json:
            new URL(route.request().url()).pathname === '/shows'
              ? shows
              : { ...shows[0], _embedded: { episodes: [] } },
        }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Add Saved Drama to Watch later', exact: true }).click();
  await page.getByRole('button', { name: 'Add Saved Comedy to Watch later', exact: true }).click();
});
test('watchlist card removal is direct, reversible and leaves saved titles intact', async ({
  page,
}, testInfo) => {
  await nav(page, 'Playlists');
  await expect(page.locator('main')).not.toContainText('mood needs a home');
  await page.locator('.playlist-card').filter({ hasText: 'Watch later' }).click();
  await expect(page.getByText('Remove from list', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Remove Saved Drama from this playlist', exact: true }).press('Space');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeFocused();
  await undo.press('Enter');
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  await nav(page, 'My library');
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('library-qol.png'), fullPage: true });
});
test('untouched playlist undo stays for twelve seconds, then expires without deleting the title', async ({ page }) => {
  await nav(page, 'Playlists');
  await page.locator('.playlist-card').filter({ hasText: 'Watch later' }).click();
  await page.clock.install();
  await page.getByRole('button', { name: 'Remove Saved Drama from this playlist', exact: true }).click();
  await page.mouse.move(0, 0);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeVisible();
  await page.clock.fastForward(9_000);
  await expect(undo).toBeVisible();
  await page.clock.fastForward(4_000);
  await expect(undo).toHaveCount(0);
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await nav(page, 'My library');
  await expect(page.getByTestId('media-card')).toHaveCount(2);
});
test('selected library titles can be removed from a chosen watchlist without deleting records', async ({
  page,
}) => {
  await nav(page, 'My library');
  await page.getByRole('button', { name: 'Select titles', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select Saved Drama', exact: true }).check();
  await page.getByRole('button', { name: 'Remove from playlist', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove titles from a playlist' });
  await expect(dialog.getByLabel('Playlist to remove from', { exact: true })).toHaveValue(
    'watch-later',
  );
  await dialog.getByRole('button', { name: 'Remove from this playlist', exact: true }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  await nav(page, 'Playlists');
  await page.locator('.playlist-card').filter({ hasText: 'Watch later' }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(1);
});
test('milestones keeps the primary Settings entry without duplicate footer control', async ({
  page,
}) => {
  await nav(page, 'Milestones');
  await expect(
    page.locator('footer').getByRole('button', { name: 'Settings', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.locator('aside').getByRole('button', { name: 'Settings', exact: true }),
  ).toBeVisible();
  await page.locator('aside').getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
});

test('narrow selection controls stay reachable and removal preview is accessible', async ({ page }, info) => {
  await nav(page, 'My library');
  await page.setViewportSize({ width: 760, height: 844 });
  await page.getByRole('button', { name: 'Select titles', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select Saved Drama', exact: true }).check();
  const remove = page.getByRole('button', { name: 'Remove from playlist', exact: true });
  await remove.focus();
  await expect(remove).toBeFocused();
  await expect(remove).toBeInViewport();
  const toolbarScan = await new AxeBuilder({ page }).analyze();
  await info.attach('axe-selection-small-desktop.json', { body: JSON.stringify(toolbarScan), contentType: 'application/json' });
  expect(toolbarScan.violations).toEqual([]);
  await page.screenshot({ path: info.outputPath('selection-small-desktop.png'), fullPage: false });
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Remove titles from a playlist' });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const scan = await new AxeBuilder({ page }).analyze();
  await info.attach('axe-removal-small-desktop.json', { body: JSON.stringify(scan), contentType: 'application/json' });
  expect(scan.violations).toEqual([]);
  const confirm = dialog.getByRole('button', { name: 'Remove from this playlist', exact: true });
  await confirm.focus();
  await expect(confirm).toBeFocused();
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('remove-small-desktop.png'), fullPage: false });
});

import { openRandomPick } from './helpers/random-pick';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';
async function expectInViewport(control: Locator) {
  await expect(control).toBeVisible();
  const bounds = await control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      top: r.top,
      bottom: r.bottom,
      left: r.left,
      right: r.right,
      width: innerWidth,
      height: innerHeight,
    };
  });
  expect(bounds.top).toBeGreaterThanOrEqual(0);
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.height);
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(bounds.width);
}
const shows = [
  { id: 801, name: 'Saved Drama', genres: ['Drama'], runtime: 25, type: 'Scripted' },
  { id: 802, name: 'Saved Comedy', genres: ['Comedy'], runtime: 50, type: 'Scripted' },
  {
    id: 803,
    name: 'Catalog Fantasy',
    genres: ['Fantasy'],
    runtime: 24,
    type: 'Animation',
    language: 'Japanese',
  },
].map((s) => ({
  ...s,
  summary: '<p>Catalog fixture.</p>',
  image: null,
  status: 'Running',
  rating: { average: 8 },
  premiered: '2020-01-01',
}));
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/shows')
      return route.fulfill({
        status: url.searchParams.get('page') === '0' ? 200 : 404,
        headers: { 'access-control-allow-origin': '*' },
        json: url.searchParams.get('page') === '0' ? shows : {},
      });
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        ...shows.find((s) => url.pathname === `/shows/${s.id}`),
        _embedded: { episodes: [] },
      },
    });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'View Saved Drama', exact: true })).toBeVisible();
});
test('picker is not limited by surrounding library search and recovers from unavailable type', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const name of ['Saved Drama', 'Saved Comedy'])
    await page.getByRole('button', { name: `Add ${name} to Watch later`, exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: /^My library/ })
    .click();
  await page.getByPlaceholder('Search your saved titles…').fill('Saved Drama');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await openRandomPick(page);
  const dialog = page.getByRole('dialog', { name: 'Random pick' });
  await dialog.getByText('Change preferences', { exact: true }).click();
  await expect(dialog.getByLabel('Pick from', { exact: true })).toHaveValue('library');
  await expect(dialog.locator('#pick-feedback h3')).toHaveText(/Saved (Drama|Comedy)/);
  for (const category of ["Comedy", "Drama", "Scripted · show type"])
    await expect(dialog.getByRole('group', { name: 'Pick categories', exact: true }).getByRole('checkbox', { name: category, exact: true })).toBeVisible();
  await dialog.getByLabel('Pick title type', { exact: true }).selectOption('movie');
  await expect(dialog).toContainText('No eligible titles match these choices');
  const pick = dialog.getByRole('button', { name: 'Pick a title', exact: true });
  await expect(pick).toHaveAttribute('aria-disabled', 'true');
  await pick.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'View title', exact: true })).toHaveCount(0);
  await expectInViewport(pick);
  await expectInViewport(dialog.getByRole('button', { name: 'Reset choices', exact: true }));
  await expectInViewport(dialog.getByRole('button', { name: 'Browse more titles', exact: true }));
  const emptyScan = await new AxeBuilder({ page }).analyze();
  await info.attach('axe-picker-no-match.json', {
    body: JSON.stringify(emptyScan),
    contentType: 'application/json',
  });
  expect(emptyScan.violations).toEqual([]);
  await page.screenshot({ path: info.outputPath('picker-no-match-desktop.png'), fullPage: false });
  await dialog.getByRole('button', { name: 'Reset choices', exact: true }).click();
  const another = dialog.getByRole('button', { name: 'Another pick', exact: true });
  await expect(another).toBeFocused();
  await expect(another).toHaveAttribute('aria-disabled', 'false');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'View title', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('picker-recovery-desktop.png'), fullPage: false });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Random pick', exact: true })).toBeFocused();
});
test('new users can pick from the loaded catalog and switch sources with honest empty recovery', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 760, height: 844 });
  await openRandomPick(page);
  const dialog = page.getByRole('dialog', { name: 'Random pick' });
  await dialog.getByText('Change preferences', { exact: true }).click();
  await expect(dialog.getByLabel('Pick from', { exact: true })).toHaveValue('catalog');
  await expect(dialog).toContainText('not the entire catalog');
  for (const category of ["Animation · show type", "Comedy", "Drama", "Fantasy", "Scripted · show type"])
    await expect(dialog.getByRole('group', { name: 'Pick categories', exact: true }).getByRole('checkbox', { name: category, exact: true })).toBeVisible();
  await dialog.getByRole('group', { name: 'Pick categories', exact: true }).getByRole('checkbox', { name: 'Fantasy', exact: true }).check();
  await expect(dialog.getByRole('heading', { name: 'Catalog Fantasy', exact: true })).toBeVisible();
  await expectInViewport(dialog.getByRole('button', { name: 'Reset choices', exact: true }));
  await expectInViewport(dialog.getByRole('button', { name: 'View title', exact: true }));
  await dialog.getByLabel('Pick from', { exact: true }).selectOption('library');
  await expect(dialog).toContainText('No titles are saved yet');
  await expect(dialog.getByRole('group', { name: 'Pick categories', exact: true }).locator('input[type=checkbox]:checked')).toHaveCount(0);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expectInViewport(dialog.getByRole('button', { name: 'Pick a title', exact: true }));
  await expectInViewport(dialog.getByRole('button', { name: 'Browse more titles', exact: true }));
  await expectInViewport(dialog.getByRole('button', { name: 'Cancel', exact: true }));
  await page.screenshot({
    path: info.outputPath('picker-empty-source-small-desktop.png'),
    fullPage: false,
  });
  await dialog.getByRole('button', { name: 'Browse more titles', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'View Catalog Fantasy', exact: true }),
  ).toBeVisible();
});

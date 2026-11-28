import { openRandomPick } from './helpers/random-pick';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { navigate } from './helpers/navigation';
import { settingsCategory } from './helpers/settings';
const show = {
  id: 55,
  name: 'Release accessibility series',
  genres: ['Drama'],
  runtime: 25,
  summary: '<p>Test fixture.</p>',
  rating: { average: 8 },
  image: null,
  premiered: '2020-01-01',
  status: 'Running',
};
const episode = {
  id: 551,
  season: 1,
  number: 1,
  name: 'Hidden episode title',
  airdate: '2099-01-01',
  airstamp: '2099-01-01T12:00:00Z',
};
async function scan(page: Page, info: TestInfo, name: string) {
  const dialog = page.locator('dialog[open]');
  if (await dialog.count()) {
    await expect
      .poll(() => dialog.evaluate((el) => el.contains(document.activeElement)))
      .toBe(true);
    await page.keyboard.press('Tab');
    await expect
      .poll(() => dialog.evaluate((el) => el.contains(document.activeElement)))
      .toBe(true);
    await page.keyboard.press('Shift+Tab');
    await expect
      .poll(() => dialog.evaluate((el) => el.contains(document.activeElement)))
      .toBe(true);
  }
  const result = await new AxeBuilder({ page })
    .options({ rules: { 'label-content-name-mismatch': { enabled: true } } })
    .analyze();
  await info.attach(`axe-new-${name}.json`, {
    body: JSON.stringify(result, null, 2),
    contentType: 'application/json',
  });
  await page.screenshot({ path: info.outputPath(`new-${name}.png`), fullPage: true });
  expect(result.violations, JSON.stringify(result.violations, null, 2)).toEqual([]);
}
for (const [theme, width] of [
  ['dark', 1440],
  ['light', 1440],
  ['oled', 1440],
  ['light', 760],
] as const) {
  test(`new rendered features accessibility ${theme} ${width}`, async ({ page, context }, info) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height: width === 760 ? 844 : 1000 });
    await context.route('https://api.tvmaze.com/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json:
          path === '/shows'
            ? [show]
            : path.endsWith('/episodes')
              ? [episode]
              : { ...show, _embedded: { episodes: [] } },
      });
    });
    await page.goto('/');
    await page
      .getByRole('button', { name: `Add ${show.name} to Watch later`, exact: true })
      .click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    let settings = page.getByRole('dialog', { name: 'Settings', exact: true });
    await settingsCategory(settings, 'Appearance');
    await settings.getByLabel('Theme', { exact: true }).selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await settingsCategory(settings, 'Backup');
    await scan(page, info, 'backup-confidence');
    await settings.getByRole('button', { name: 'Done', exact: true }).click();
    await navigate(page, 'My library');
    await page.getByText('More filters', { exact: true }).click();
    await scan(page, info, 'smart-filters');
    await page.getByRole('button', { name: 'Select titles', exact: true }).click();
    await page.getByRole('checkbox', { name: `Select ${show.name}`, exact: true }).check();
    await page.getByRole('button', { name: 'Change statuses', exact: true }).click();
    await expect(
      page.getByRole('dialog', { name: 'Change selected watch statuses', exact: true }),
    ).toBeVisible();
    await scan(page, info, 'bulk-preview');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Cancel selection', exact: true }).click();
    await openRandomPick(page);
    const picker = page.getByRole('dialog', { name: 'Random pick', exact: true });
    await expect(picker.getByRole('button', { name: 'View title', exact: true })).toBeVisible();
    await scan(page, info, 'picker');
    await page.keyboard.press('Escape');
    await page
      .getByRole('button', { name: `View ${show.name}`, exact: true })
      .first()
      .click();
    const detail = page.getByRole('dialog', { name: show.name, exact: true });
    await detail
      .locator('summary')
      .filter({ hasText: /^Episode checklist & rewatches$/ })
      .click();
    const panel = detail.getByRole('region', { name: 'Episode checklist and rewatches' });
    await panel.getByRole('button', { name: 'Refresh episode list', exact: true }).click();
    await expect(panel.getByLabel('Status for Episode S1 E1', { exact: true })).toBeVisible();
    await panel.scrollIntoViewIfNeeded();
    await scan(page, info, 'episode-panel');
    await page.keyboard.press('Escape');
    await navigate(page, 'Continue watching');
    const inbox = page.getByRole('region', { name: 'New episode inbox', exact: true });
    await inbox.locator('summary').click();
    await inbox.getByLabel('Show my episode inbox', { exact: true }).check();
    await expect(inbox).toContainText('2099');
    await scan(page, info, 'episode-inbox');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  });
}

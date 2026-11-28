import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { navigate } from './helpers/navigation';
import { holdWrites, releaseWrites } from './helpers/idb';
const show = {
  id: 1,
  name: 'Episode Show',
  summary: '<p>Test catalog.</p>',
  genres: ['Drama'],
  status: 'Running',
  image: null,
  rating: { average: 8 },
};
const episodes = [
  {
    id: 10,
    season: 1,
    number: 1,
    name: 'Secret Reveal',
    airdate: '2020-01-01',
    airstamp: '2020-01-01T12:00:00Z',
  },
  {
    id: 11,
    season: 1,
    number: 2,
    name: 'Future Reveal',
    airdate: '2099-01-01',
    airstamp: '2099-01-01T12:00:00Z',
  },
  {
    id: 12,
    season: 0,
    number: null,
    name: 'Surprise Special',
    airdate: '',
    airstamp: null,
    type: 'significant_special',
  },
];
async function openPanel(page: Page) {
  await page.getByRole('button', { name: 'View Episode Show', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Episode Show', exact: true });
  await dialog
    .locator('summary')
    .filter({ hasText: /^Episode checklist & rewatches$/ })
    .click();
  return dialog.getByRole('region', { name: 'Episode checklist and rewatches' });
}
async function persisted(page: Page) {
  return page.evaluate(
    () =>
      new Promise<Record<string, any>>((resolve, reject) => {
        const open = indexedDB.open('whats-next-library', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const req = db.transaction('library').objectStore('library').get('current');
          req.onsuccess = () => {
            resolve(req.result);
            db.close();
          };
        };
      }),
  );
}
test.beforeEach(async ({ page, context }) => {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json:
        path === '/shows'
          ? [show]
          : path.endsWith('/episodes')
            ? episodes
            : { ...show, _embedded: { episodes: [] } },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Add Episode Show to Watch later', exact: true }).click();
});
test('checklist is spoiler safe, tracks specials, preserves legacy count and retains keyboard focus', async ({
  page,
}, testInfo) => {
  const panel = await openPanel(page);
  await panel.getByRole('button', { name: 'Refresh episode list', exact: true }).click();
  const status = panel.getByLabel('Status for Episode S1 E1', { exact: true });
  await expect(status).toBeVisible();
  await expect(panel).not.toContainText('Secret Reveal');
  await holdWrites(page);
  await status.focus();
  await status.selectOption('watched');
  await expect(status).toBeFocused();
  await releaseWrites(page);
  await expect(status).toHaveValue('watched');
  await expect(status).toBeFocused();
  await panel.getByLabel('Status for Special S0 E?', { exact: true }).selectOption('skipped');
  await expect(panel).toContainText('1 checked watched · 1 skipped');
  const state = await persisted(page);
  expect(state.progress['tvmaze:1'].episodesWatched).toBe(0);
  expect(state.episodeTracking['tvmaze:1'].sessions[0].marks['tvmaze:episode:10'].status).toBe(
    'watched',
  );
  await panel.getByLabel('Show episode titles (spoilers)', { exact: true }).check();
  await expect(panel).toContainText('Secret Reveal');
  await page.screenshot({
    path: testInfo.outputPath('episode-checklist-desktop.png'),
    fullPage: true,
  });
});
test('rewatch, reload, and explicit count reconciliation preserve original journal', async ({
  page,
}) => {
  let panel = await openPanel(page);
  await panel.getByRole('button', { name: 'Refresh episode list', exact: true }).click();
  await panel.getByLabel('Status for Episode S1 E1', { exact: true }).selectOption('watched');
  await panel
    .locator('summary')
    .filter({ hasText: /^Start a separate rewatch$/ })
    .click();
  await panel.getByLabel('Rewatch name (optional)', { exact: true }).fill('Weekend');
  await panel.getByRole('button', { name: 'Start rewatch', exact: true }).click();
  await expect(panel.getByLabel('Viewing session')).not.toHaveValue('original');
  await panel.getByRole('button', { name: '+1 rewatch episode', exact: true }).click();
  await expect(panel).toContainText('Manual rewatch count: 1');
  const before = await persisted(page);
  await page.reload();
  panel = await openPanel(page);
  await expect(panel.getByLabel('Viewing session').locator('option:checked')).toHaveText('Weekend');
  await panel.getByLabel('Viewing session').selectOption('original');
  await expect(panel).toContainText('1 checked watched');
  await panel
    .getByRole('button', { name: 'Use checked episodes as progress count…', exact: true })
    .click();
  await expect(panel).toContainText('Earlier history and your bookmark are kept');
  await panel.getByRole('button', { name: 'Replace count with 1', exact: true }).click();
  await expect
    .poll(async () => (await persisted(page)).progress['tvmaze:1'].episodesWatched)
    .toBe(1);
  const after = await persisted(page);
  expect(after.history.slice(0, before.history.length)).toEqual(before.history);
  expect(after.episodeTracking['tvmaze:1'].sessions[1].manualCount).toBe(1);
});
test('episode inbox is opt-in and preserves cached data on provider failure', async ({
  page,
  context,
}, testInfo) => {
  await navigate(page, 'Continue watching');
  const inbox = page.getByRole('region', { name: 'New episode inbox' });
  await inbox.locator('summary').click();
  await expect(
    inbox.getByRole('button', { name: 'Refresh Episode Show', exact: true }),
  ).not.toBeVisible();
  await inbox.getByLabel('Show my episode inbox', { exact: true }).check();
  await inbox.getByRole('button', { name: 'Refresh Episode Show', exact: true }).click();
  await expect(inbox).toContainText('2099');
  await expect(inbox).toContainText('1 episode with no announced date');
  await expect(inbox).not.toContainText('Future Reveal');
  await context.route('https://api.tvmaze.com/shows/1/episodes?specials=1', (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await inbox.getByRole('button', { name: 'Refresh Episode Show', exact: true }).click();
  await expect(inbox.getByRole('alert')).toContainText('unavailable');
  await expect(inbox).toContainText('2099');
  await inbox.getByRole('button', { name: 'Snooze 7 days', exact: true }).click();
  await expect(inbox).toContainText('Snoozed until');
  await inbox.getByRole('button', { name: 'End snooze', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('episode-inbox-desktop.png'), fullPage: true });
  await inbox.getByRole('button', { name: 'Open checklist', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Episode checklist and rewatches' })).toBeVisible();
});
test('manual episode drafts do not block unrelated progress save and narrow checklist fits', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 760, height: 844 });
  const panel = await openPanel(page);
  await panel
    .locator('summary')
    .filter({ hasText: /^Add a manual episode$/ })
    .click();
  await panel.getByLabel('Season', { exact: true }).fill('-');
  await panel.getByRole('button', { name: 'Mark manual episode watched', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('whole');
  const d = page.getByRole('dialog', { name: 'Episode Show', exact: true });
  expect(await d.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.screenshot({
    path: testInfo.outputPath('episode-checklist-small-desktop.png'),
    fullPage: true,
  });
  await d.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(d).not.toContainText('Enter a number');
});

test('inbox preference acknowledges pending writes, retains focus, and rolls back failed persistence', async ({
  page,
}) => {
  await navigate(page, 'Continue watching');
  const inbox = page.getByRole('region', { name: 'New episode inbox' });
  await inbox.locator('summary').click();
  const toggle = inbox.getByLabel('Show my episode inbox', { exact: true });
  await holdWrites(page);
  await toggle.check();
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeFocused();
  await expect(inbox.getByRole('status')).toHaveText('Saving inbox preference…');
  await expect(
    inbox.getByRole('button', { name: 'Refresh Episode Show', exact: true }),
  ).not.toBeVisible();
  await releaseWrites(page);
  await expect(
    inbox.getByRole('button', { name: 'Refresh Episode Show', exact: true }),
  ).toBeVisible();
  await expect(toggle).toBeFocused();
  await expect.poll(async () => (await persisted(page)).settings.episodeInboxEnabled).toBe(true);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (this.name === 'library')
        throw new DOMException('Injected write failure', 'QuotaExceededError');
      return original.call(this, value, key);
    };
  });
  await toggle.click();
  await expect(inbox.getByRole('alert')).toContainText('storage is full');
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeFocused();
  await expect.poll(async () => (await persisted(page)).settings.episodeInboxEnabled).toBe(true);
  await page.reload();
  await navigate(page, 'Continue watching');
  await expect(page.getByLabel('Show my episode inbox', { exact: true })).toBeChecked();
});

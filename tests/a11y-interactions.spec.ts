import { expect, test } from '@playwright/test';
import { navigate } from './helpers/navigation';
import { holdWrites, releaseWrites, failWrites, type ProbeWindow } from './helpers/idb';

test.use({ actionTimeout: 7_000 });

const show = {
  id: 1,
  name: 'Keyboard series',
  genres: [],
  image: null,
  externals: {},
  _embedded: { episodes: [] },
};
test.beforeEach(async ({ page, context }) => {
  await context.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const probe = window as ProbeWindow;
      probe.writeAttempts = (probe.writeAttempts ?? 0) + 1;
      if (probe.failWrites) throw new DOMException('Fixture failure', 'QuotaExceededError');
      return original.call(this, value, key);
    };
  });
  await context.route('https://api.tvmaze.com/**', (route) =>
    route.fulfill({ json: new URL(route.request().url()).pathname === '/shows' ? [show] : show }),
  );
  console.log('interaction: open Discover');
  await page.goto('/');
  await expect(page.getByRole('button', { name: `View ${show.name}`, exact: true })).toBeVisible();
  console.log('interaction: open detail');
  await page.getByRole('button', { name: `View ${show.name}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: show.name, exact: true });
  console.log('interaction: set Watching');
  await dialog
    .getByRole('combobox', { name: 'Watch status', exact: true })
    .selectOption('watching');
  console.log('interaction: save progress');
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.')).toBeVisible();
  console.log('interaction: close detail');
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
});

test('Continue count retains focus during a pending save and guards repeated activation', async ({
  page,
}) => {
  await navigate(page, 'Continue watching');
  const count = page.getByTestId('resume-card').locator('.resume-actions button').last();
  await expect(count).toHaveAccessibleName(`+1 episode, ${show.name}`);
  await holdWrites(page);
  await count.focus();
  await page.keyboard.press('Enter');
  await expect(count).toHaveAttribute('aria-disabled', 'true');
  await expect(count).toBeFocused();
  await page.keyboard.press('Enter');
  await releaseWrites(page);
  await expect(count).toHaveAttribute('aria-disabled', 'false');
  await expect(count).toBeFocused();
  await expect(page.getByTestId('resume-card')).toContainText('1 episode logged');
  await expect(page.locator('.progress-undo [role="status"]')).toContainText(
    `Progress saved: ${show.name}`,
  );
  // Reload verifies persisted state rather than only a transient React notification.
  await page.reload();
  await navigate(page, 'Continue watching');
  await expect(page.getByTestId('resume-card')).toContainText('1 episode logged');

  await expect(
    page
      .getByTestId('resume-card')
      .getByRole('button', { name: `Edit progress for ${show.name}`, exact: true }),
  ).toHaveCount(2);
});

test('achievement dismissal waits while hovered or keyboard focused', async ({ page }) => {
  await page.clock.install();
  await navigate(page, 'My library');
  await page.getByRole('button', { name: `+1 episode, ${show.name}`, exact: true }).click();
  const achievement = page.locator('.celebration');
  await expect(achievement).toBeVisible();
  const status = achievement.getByRole('status');
  await expect(status).toHaveCount(1);
  await expect(status.locator('.eyebrow')).toHaveCount(0);
  await expect(status).toContainText('And… action!');
  await expect(status).toContainText('Log your first episode.');
  await expect(status.getByRole('button')).toHaveCount(0);
  await expect(achievement.getByRole('heading')).toHaveCount(0);
  await expect(
    achievement.getByRole('button', { name: 'Dismiss achievement', exact: true }),
  ).toBeVisible();
  await achievement.hover();
  await page.clock.fastForward(7000);
  await expect(achievement).toBeVisible();
  const dismiss = achievement.getByRole('button', { name: 'Dismiss achievement', exact: true });
  await dismiss.focus();
  await page.mouse.move(1, 1);
  await page.clock.fastForward(7000);
  await expect(achievement).toBeVisible();
  await expect(dismiss).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dismiss).not.toBeFocused();
  expect(await page.evaluate(() => document.hasFocus())).toBe(true);
  await page.clock.fastForward(6501);
  await expect(achievement).not.toBeVisible();
});

test('Undo retains focus through failed and paused retry without duplicate writes', async ({
  page,
}) => {
  const undo = page.locator('.progress-undo');
  const action = undo.locator('.button');
  await failWrites(page, true);
  await action.click();
  await expect(undo.getByRole('alert')).toBeVisible();
  await expect(action).toBeFocused();
  await failWrites(page, false);
  await holdWrites(page);
  const before = await page.evaluate(() => (window as ProbeWindow).writeAttempts ?? 0);
  await action.click();
  await expect(action).toHaveAttribute('aria-disabled', 'true');
  await expect(action).toBeFocused();
  await page.keyboard.press('Enter');
  await releaseWrites(page);
  await expect(undo).not.toBeVisible();
  expect(await page.evaluate(() => (window as ProbeWindow).writeAttempts)).toBe(before + 1);
  await navigate(page, 'My library');
  await expect(page.getByTestId('media-card')).toContainText('Plan to watch');
});

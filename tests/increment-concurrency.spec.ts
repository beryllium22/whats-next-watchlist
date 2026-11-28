import { expect, test } from '@playwright/test';
import { holdWrites, releaseWrites, failWrites, type ProbeWindow } from './helpers/idb';
import { navigate } from './helpers/navigation';

const shows = [1, 2].map((id) => ({
  id,
  name: `Concurrent Show ${id}`,
  genres: ['Drama'],
  summary: '<p>Test series.</p>',
  image: null,
  premiered: '2020-01-01',
  status: 'Running',
}));
test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if ((window as ProbeWindow).failWrites)
        throw new DOMException('Fixture failure', 'QuotaExceededError');
      return key === undefined ? original.call(this, value) : original.call(this, value, key);
    };
  });
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*' };
    if (url.pathname === '/shows') return route.fulfill({ headers, json: shows });
    const show = shows.find((item) => url.pathname === `/shows/${item.id}`);
    if (show) return route.fulfill({ headers, json: { ...show, _embedded: { episodes: [] } } });
    return route.fulfill({ headers, status: 404, json: {} });
  });
  await page.goto('/');
  for (const show of shows) {
    await page
      .getByRole('button', { name: `Add ${show.name} to Watch later`, exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: `Manage playlists for ${show.name}`, exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: `View ${show.name}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: show.name, exact: true });
    await dialog
      .getByRole('combobox', { name: 'Watch status', exact: true })
      .selectOption('watching');
    await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
    await expect(dialog.getByText('Progress saved in every playlist.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  }
  await navigate(page, 'My library');
  for (const id of [1, 2]) {
    await expect(page.locator(`[data-media-id="tvmaze:${id}"]`)).toContainText('0 episodes');
    await expect(
      page.getByRole('button', { name: `+1 episode, Concurrent Show ${id}`, exact: true }),
    ).toBeVisible();
  }
});

test('two titles save independently while duplicate same-title clicks are ignored', async ({
  page,
}) => {
  await holdWrites(page);
  const first = page.getByRole('button', { name: '+1 episode, Concurrent Show 1', exact: true });
  await first.click();
  const saving = page.getByRole('button', { name: 'Saving…, Concurrent Show 1', exact: true });
  await expect(saving).toHaveAttribute('aria-disabled', 'true');
  await saving.evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await page.getByRole('button', { name: '+1 episode, Concurrent Show 2', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Saving…, Concurrent Show 2', exact: true }),
  ).toBeVisible();
  await releaseWrites(page);
  for (const id of [1, 2]) {
    await expect(page.locator(`[data-media-id="tvmaze:${id}"]`)).toContainText('1 episode');
    await expect(
      page.getByRole('button', { name: `+1 episode, Concurrent Show ${id}`, exact: true }),
    ).not.toHaveAttribute('aria-disabled', 'true');
  }
  await expect(
    page.getByRole('status').filter({ hasText: 'Logged one more episode.' }),
  ).toBeVisible();
  await page.reload();
  await navigate(page, 'Continue watching');
  for (const id of [1, 2])
    await expect(
      page.getByTestId('resume-card').filter({ hasText: `Concurrent Show ${id}` }),
    ).toContainText('1 episode logged');
  await holdWrites(page);
  for (const id of [1, 2])
    await page
      .getByRole('button', { name: `+1 episode, Concurrent Show ${id}`, exact: true })
      .click();
  await releaseWrites(page);
  for (const id of [1, 2])
    await expect(
      page.getByTestId('resume-card').filter({ hasText: `Concurrent Show ${id}` }),
    ).toContainText('2 episodes logged');
});

test('a failed increment unlocks that title for a successful retry without changing another title', async ({
  page,
}) => {
  await failWrites(page, true);
  await page.getByRole('button', { name: '+1 episode, Concurrent Show 1', exact: true }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'storage is full' }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: '+1 episode, Concurrent Show 1', exact: true }),
  ).not.toHaveAttribute('aria-disabled', 'true');
  await failWrites(page, false);
  await page.getByRole('button', { name: '+1 episode, Concurrent Show 1', exact: true }).click();
  await expect(page.locator('[data-media-id="tvmaze:1"]')).toContainText('1 episode');
  await expect(page.locator('[data-media-id="tvmaze:2"]')).toContainText('0 episodes');
});

test('custom-title duplicate submits create one record, and a failed attempt can be retried', async ({
  page,
}) => {
  await page
    .locator('.page-title')
    .getByRole('button', { name: 'Add manually', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Add custom title', exact: true });
  await dialog.getByLabel('Title', { exact: true }).fill('One custom record');
  await failWrites(page, true);
  await dialog.locator('form').evaluate((form) => (form as HTMLFormElement).requestSubmit());
  await expect(dialog.getByRole('alert')).toContainText('storage is full');
  await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue('One custom record');
  await failWrites(page, false);
  await holdWrites(page);
  await dialog.locator('form').evaluate((form) => {
    (form as HTMLFormElement).requestSubmit();
    (form as HTMLFormElement).requestSubmit();
  });
  await expect(dialog.getByLabel('Title', { exact: true })).toBeDisabled();
  await releaseWrites(page);
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId('media-card').filter({ hasText: 'One custom record' })).toHaveCount(
    1,
  );
  await page.reload();
  await navigate(page, 'My library');
  await expect(page.getByTestId('media-card').filter({ hasText: 'One custom record' })).toHaveCount(
    1,
  );
});

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { settingsCategory } from './helpers/settings';

async function openWatchSites(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(dialog, 'Watch sites');
  return dialog.getByRole('region', { name: 'Watch sites', exact: true });
}

test('a stale site draft can be reviewed without overwriting an unrelated saved field', async ({ page, context }) => {
  await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [] }));
  const manager = await openWatchSites(page);
  await manager.getByRole('button', { name: 'Add watch site', exact: true }).click();
  const name = manager.getByLabel('Site name', { exact: true });
  const address = manager.getByLabel('Website address', { exact: true });
  const save = manager.getByRole('button', { name: 'Save watch site', exact: true });
  await name.fill('Cinema');
  await address.fill('watch.example');
  await save.click();
  await manager.getByRole('button', { name: 'Edit Cinema', exact: true }).click();
  await name.fill('Renamed cinema');

  const second = await context.newPage();
  const secondManager = await openWatchSites(second);
  await secondManager.getByRole('button', { name: 'Edit Cinema', exact: true }).click();
  await secondManager.getByLabel('Website address', { exact: true }).fill('https://watch.example/new');
  await secondManager.getByRole('button', { name: 'Save watch site', exact: true }).click();
  await expect(secondManager.getByRole('link', { name: 'Open Cinema', exact: true })).toHaveAttribute('href', 'https://watch.example/new');

  await save.click();
  await expect(manager.getByText(/Saved now.*watch\.example\/new/)).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(name).toHaveValue('Renamed cinema');
  await expect(manager.getByRole('link', { name: 'Open Cinema', exact: true })).toHaveAttribute('href', 'https://watch.example/new');
  await manager.getByRole('button', { name: 'Review against saved settings', exact: true }).click();
  await expect(address).toHaveValue('https://watch.example/new');
  await expect(name).toHaveValue('Renamed cinema');
  await save.click();
  await expect(manager.getByRole('link', { name: 'Open Renamed cinema', exact: true })).toHaveAttribute('href', 'https://watch.example/new');
});

import { expandDisclosure } from './disclosures';
import { expect, type Locator } from '@playwright/test';

export async function settingsCategory(dialog: Locator, name: string) {
  await expect(dialog).toBeVisible();
  const legacyRecovery = name === 'Backup';
  if (legacyRecovery) name = 'Files & portability';
  const selector = dialog.getByLabel('Settings category', { exact: true });
  if (await selector.isVisible()) await selector.selectOption(name);
  else await dialog.getByRole('navigation', { name: 'Settings categories' }).getByRole('button', { name: name === 'Catalogs & ratings' ? 'Catalogs' : name === 'Files & portability' ? 'Files' : name, exact: true }).click();
  if (legacyRecovery) await expandDisclosure(dialog, 'Advanced recovery');
  if (name === 'Catalogs & ratings') await expandDisclosure(dialog, 'Connect or update TMDB');
}

export async function settingsRecovery(dialog: Locator) {
  await settingsCategory(dialog, 'Files & portability');
  await expandDisclosure(dialog, 'Advanced recovery');
}

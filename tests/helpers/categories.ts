import { expect, type Locator } from '@playwright/test';

export async function checkCategory(group: Locator, name: string) {
  const checkbox = group.getByRole('checkbox', { name, exact: true });
  if (!(await checkbox.isVisible())) {
    await group.getByRole('button', { name: /^Show more categories/ }).click();
  }
  await checkbox.check();
  await expect(checkbox).toBeChecked();
}

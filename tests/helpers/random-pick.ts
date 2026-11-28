import type { Page } from '@playwright/test';

export async function openRandomPick(page: Page) {
  const button = page.getByRole('button', { name: 'Random pick', exact: true });
  if (!(await button.isVisible())) await page.locator('.catalog-options > summary').click();
  await button.click();
}

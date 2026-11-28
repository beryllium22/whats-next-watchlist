import { type Page } from '@playwright/test';

// Discover keeps secondary tasks in Options; saved-library pages expose this
// action directly. Exercise the actual disclosure, never force-click hidden UI.
export async function manualAddButton(page: Page) {
  const button = page.locator('.catalog-options, .page-title').getByRole('button', { name: 'Add manually', exact: true });
  if (!(await button.isVisible())) await page.locator('.catalog-options > summary').click();
  return button;
}

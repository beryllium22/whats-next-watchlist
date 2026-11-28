import { type Page } from '@playwright/test';

// Windows uses the same sidebar destinations at every window size and zoom.
export async function navigate(page: Page, name: string) {
  if (name === 'Settings') {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    return;
  }
  await page
    .getByRole('navigation', { name: 'Main navigation', exact: true })
    .getByRole('button', { name: name === 'My library' ? /^My library(?: \d+ titles?)?$/ : name, exact: true })
    .click();
}

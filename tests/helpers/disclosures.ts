import { type Locator } from '@playwright/test';

export async function expandDisclosure(container: Locator, name: string) {
  const summary = container.locator('summary').filter({ hasText: name });
  if (!(await summary.locator('..').evaluate((element: HTMLDetailsElement) => element.open))) await summary.click();
}

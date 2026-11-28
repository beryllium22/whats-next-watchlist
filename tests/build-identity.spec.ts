import { expect, test } from '@playwright/test';
import { settingsCategory } from './helpers/settings';

test('About identifies the exact CI source without claiming publication', async ({ page, context }, testInfo) => {
  await context.route('https://api.tvmaze.com/**', route => route.fulfill({ json: [] }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(dialog, 'About');
  const identity = dialog.getByTestId('build-identity');
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_SHA) {
    await expect(identity).toHaveText(`CI build · Source ${process.env.GITHUB_SHA.slice(0, 12)}`);
  } else {
    await expect(identity).toHaveText('Local development build · Source revision unavailable');
  }
  await expect(dialog.getByText('The version number alone does not identify a build. Publication status is not checked by the app.')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('about-build-identity.png') });
});

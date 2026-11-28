import { expect, test, type Locator } from '@playwright/test';
import { navigate } from './helpers/navigation';
import { settingsCategory, settingsRecovery } from './helpers/settings';

// Exercise text scaling independently of viewport reflow. These are browser
// layout/interaction checks, not approval of native Windows rendering.
async function expectReadable(dialog: Locator, rootSize: number) {
  const issues = await dialog.evaluate((element, minimumSize) => {
    const issues: string[] = [];
    const bounds = element.getBoundingClientRect();
    if (document.documentElement.scrollWidth > window.innerWidth + 1) issues.push('Page horizontal overflow');
    for (const node of [element, ...element.querySelectorAll<HTMLElement>('*')]) {
      if (!(node instanceof HTMLElement) || !node.checkVisibility() || node.closest('.visually-hidden')) continue;
      const label = `${node.tagName}.${node.className}: ${(node.textContent ?? '').trim().slice(0, 60)}`;
      const hasText = [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent?.trim());
      const isTextControl = node.matches('input:not([type="checkbox"]):not([type="file"]), select, textarea');
      if ((hasText || isTextControl) && parseFloat(getComputedStyle(node).fontSize) < minimumSize - 0.01) {
        issues.push(`Small text: ${label}`);
      }
      const rect = node.getBoundingClientRect();
      if (rect.width && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)) {
        issues.push(`Outside dialog: ${label}`);
      }
      // Inputs intentionally scroll their editable value; all other boxes must
      // fit without hiding wider content in a nested horizontal scroll area.
      if (!node.matches('input, textarea') && node.clientWidth && node.scrollWidth > node.clientWidth + 1) {
        issues.push(`Horizontal overflow: ${label}`);
      }
    }
    return issues;
  }, rootSize * 13 / 16);
  expect(issues).toEqual([]);
}

for (const width of [1440, 760, 320]) {
  for (const rootSize of [16, 20]) {
    test(`Settings stays readable at ${width}px with ${rootSize}px root text`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 900 });
      await context.route('https://api.tvmaze.com/**', route => route.fulfill({ json: [] }));
      await page.goto('/');
      await page.evaluate(size => { document.documentElement.style.fontSize = `${size}px`; }, rootSize);
      await navigate(page, 'Settings');
      const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
      const check = () => expectReadable(dialog, rootSize);

      await expect(dialog.getByRole('heading', { name: 'Settings', exact: true })).toHaveCSS('font-size', `${rootSize * 19 / 16}px`);
      await expect(dialog.locator('.settings-autosave')).toHaveCSS('font-size', `${rootSize * 13 / 16}px`);
      await expect(dialog.getByLabel('Theme', { exact: true })).toHaveCSS('font-size', `${rootSize * 14 / 16}px`);
      await dialog.getByLabel('Theme', { exact: true }).selectOption('oled');
      await dialog.getByLabel('Accent color', { exact: true }).selectOption('mint');
      await dialog.getByRole('checkbox', { name: /Reduce motion/ }).check();
      const effects = dialog.locator('.milestone-effects > summary');
      await effects.focus();
      await page.keyboard.press('Enter');
      const celebrations = dialog.getByRole('checkbox', { name: /Celebrate milestones/ });
      await expect(celebrations).toBeVisible();
      await celebrations.uncheck();
      await check();
      await effects.focus();
      await page.keyboard.press('Enter');
      await expect(celebrations).toBeHidden();

      await settingsCategory(dialog, 'Watch sites');
      await dialog.getByRole('button', { name: 'Add watch site', exact: true }).click();
      await dialog.getByLabel('Site name', { exact: true }).fill('A saved watch site with a descriptive name');
      await dialog.getByLabel('Website address', { exact: true }).fill('https://example.com');
      await check();
      await dialog.getByRole('button', { name: 'Save watch site', exact: true }).click();
      await expect(dialog.getByRole('status')).toHaveText('Watch site saved.');
      await check();

      // The helper opens provider setup. Test both the collapsed and expanded
      // copy, optional labels, controls, and feedback without any provider call.
      await settingsCategory(dialog, 'Catalogs & ratings');
      const setup = dialog.locator('.catalog-setup > summary');
      await dialog.getByLabel(/TMDB API Read Access Token/).fill('fixture-session-only');
      await dialog.getByRole('button', { name: 'Connect TMDB', exact: true }).click();
      await expect(dialog.getByRole('status')).toContainText('Token set for this session');
      await check();
      await setup.focus();
      await page.keyboard.press('Enter');
      await expect(dialog.getByLabel(/TMDB API Read Access Token/)).toBeHidden();
      await check();

      await settingsCategory(dialog, 'Files & portability');
      await expect(dialog.getByRole('button', { name: 'Import backup', exact: true })).toBeHidden();
      await check();
      await settingsRecovery(dialog);
      await expect(dialog.getByRole('button', { name: 'Export backup', exact: true })).toBeVisible();
      await check();
      await dialog.locator('.advanced-recovery > summary').focus();
      await page.keyboard.press('Enter');
      await expect(dialog.getByRole('button', { name: 'Export backup', exact: true })).toBeHidden();

      await settingsCategory(dialog, 'About');
      await expect(dialog.getByRole('heading', { name: 'About Whats Next' })).toBeVisible();
      await check();
      await dialog.getByRole('button', { name: 'Done', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-accent', 'mint');
      await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');
      await navigate(page, 'Settings');
      await expect(dialog.getByLabel('Theme', { exact: true })).toHaveValue('oled');
      await dialog.locator('.milestone-effects > summary').click();
      await expect(celebrations).not.toBeChecked();
      await settingsCategory(dialog, 'Watch sites');
      await expect(dialog.locator('.watch-site-label strong')).toHaveText('A saved watch site with a descriptive name');
      await settingsCategory(dialog, 'Catalogs & ratings');
      await expect(dialog.getByLabel(/TMDB API Read Access Token/)).toHaveValue('');
    });
  }
}

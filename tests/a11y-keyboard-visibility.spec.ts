import { expect, test, type Locator } from '@playwright/test';

test.use({ actionTimeout: 7_000 });

async function expectUnobscuredFocus(control: Locator) {
  await expect(control).toBeFocused();
  const bounds = await control.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const dialog = element.closest('dialog')!;
    const body = element.closest('.dialog-body')!;
    const dialogRect = dialog.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    const headerRect = dialog.querySelector('.dialog-header')!.getBoundingClientRect();
    let left = Math.max(0, dialogRect.left, bodyRect.left);
    let right = Math.min(innerWidth, dialogRect.right, bodyRect.right);
    let top = Math.max(0, dialogRect.top, bodyRect.top, headerRect.bottom);
    let bottom = Math.min(innerHeight, dialogRect.bottom, bodyRect.bottom);
    // Include actual clipping ancestors, not just document viewport visibility.
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      const r = ancestor.getBoundingClientRect();
      if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) {
        left = Math.max(left, r.left);
        right = Math.min(right, r.right);
      }
      if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
        top = Math.max(top, r.top);
        bottom = Math.min(bottom, r.bottom);
      }
    }
    const style = getComputedStyle(element);
    return {
      control: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
      visible: { left, right, top, bottom },
      focusVisible: element.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: parseFloat(style.outlineWidth),
    };
  });
  expect(bounds.focusVisible).toBe(true);
  expect(bounds.outlineStyle).not.toBe('none');
  expect(bounds.outlineWidth).toBeGreaterThanOrEqual(2);
  expect(bounds.control.left).toBeGreaterThanOrEqual(bounds.visible.left - 1);
  expect(bounds.control.right).toBeLessThanOrEqual(bounds.visible.right + 1);
  expect(bounds.control.top).toBeGreaterThanOrEqual(bounds.visible.top - 1);
  expect(bounds.control.bottom).toBeLessThanOrEqual(bounds.visible.bottom + 1);
}

for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 760, height: 844 },
]) {
  test(`Settings keyboard focus stays unobscured at ${viewport.width}px`, async ({
    page,
    context,
  }, info) => {
    await page.setViewportSize(viewport);
    await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [] }));
    await page.goto('/');
    await page
      .getByRole('button', { name: 'Settings', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
    await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true })).toBeFocused();

    // Only actual keyboard movement from the dialog's natural initial focus.
    // Never .focus(), scrollIntoView(), evaluate-scroll, or click a field here.
    if (await dialog.getByLabel('Settings category', { exact: true }).isVisible()) {
      await page.keyboard.press('Tab');
      await expect(dialog.getByLabel('Settings category', { exact: true })).toBeFocused();
    } else {
      const nav = dialog.getByRole('navigation', { name: 'Settings categories' });
      for (const category of [
        'Appearance',
        'Watch sites',
        'Catalogs',
        'Files',
        'About',
      ]) {
        await page.keyboard.press('Tab');
        await expect(nav.getByRole('button', { name: category, exact: true })).toBeFocused();
      }
    }
    await page.keyboard.press('Tab');
    const theme = dialog.getByLabel('Theme', { exact: true });
    await expectUnobscuredFocus(theme);
    await page.screenshot({
      path: info.outputPath('settings-theme-natural-tab.png'),
      fullPage: false,
    });
    await page.keyboard.press('Tab');
    await expectUnobscuredFocus(dialog.getByLabel('Accent color', { exact: true }));
    await page.keyboard.press('Shift+Tab');
    await expectUnobscuredFocus(theme);

    const following = [
      dialog.getByLabel('Accent color', { exact: true }),
      dialog.getByLabel('Poster size', { exact: true }),
      dialog.getByRole('checkbox', { name: /Reduce motion/ }),
      dialog.getByRole('button', { name: 'Reset appearance', exact: true }),
      dialog.locator('.milestone-effects > summary'),
      dialog.getByRole('checkbox', { name: /Celebrate milestones/ }),
      dialog.getByRole('checkbox', { name: /Achievement sound/ }),
      dialog.getByRole('button', { name: 'Done', exact: true }),
    ];
    for (const control of following) {
      await page.keyboard.press('Tab');
      await expect(control).toBeFocused();
      if (await control.evaluate(element => element.tagName === 'SUMMARY')) await page.keyboard.press('Enter');
    }
    // Traversing to the bottom naturally scrolls the narrow dialog. Reverse
    // from there to ensure the sticky header does not hide the Theme control.
    for (let index = following.length - 2; index >= 0; index--) {
      await page.keyboard.press('Shift+Tab');
      await expect(following[index]).toBeFocused();
    }
    await page.keyboard.press('Shift+Tab');
    await expectUnobscuredFocus(theme);
    await page.screenshot({
      path: info.outputPath('settings-theme-natural-reverse-tab.png'),
      fullPage: false,
    });
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Settings', exact: true }),
    ).toBeFocused();
  });
}

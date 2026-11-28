import { manualAddButton } from './helpers/manual-add';
import { expandDisclosure } from './helpers/disclosures';
import { expect, test } from '@playwright/test';

const show = { id: 1, name: 'Progress first', genres: ['Drama'], summary: '<p>A long description. '.repeat(50) + '</p>',
  rating: { average: 7 }, image: { medium: 'https://static.tvmaze.com/broken.jpg' }, externals: {}, _embedded: { episodes: [] } };
test.beforeEach(async ({ context, page }) => {
  await context.route('https://static.tvmaze.com/**', route => route.abort());
  await context.route('https://api.tvmaze.com/**', route => route.fulfill({
    json: new URL(route.request().url()).pathname === '/shows' ? [show] : show,
  }));
  await page.goto('/');
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 760, height: 844 },
  // Reduced CSS viewports model desktop reflow at 200% and 400% zoom.
  { width: 720, height: 450 }, { width: 360, height: 225 }]) {
  test(`progress actions and keyboard focus remain usable at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.getByRole('button', { name: 'View Progress first', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Progress first', exact: true });
    await expect(dialog.getByRole('img', { name: 'No cover available' })).toBeVisible();
    await expect(dialog.locator('.detail-description')).not.toHaveAttribute('open');
    await expect(dialog.locator('.detail-ratings')).not.toHaveAttribute('open');
    if (viewport.height > 400) {
      for (const name of ['Save progress', 'Mark complete']) {
        const rect = await dialog.getByRole('button', { name, exact: true }).boundingBox();
        expect(rect!.y).toBeGreaterThanOrEqual(0);
        expect(rect!.y + rect!.height).toBeLessThanOrEqual(viewport.height);
      }
    }
    await page.screenshot({ path: testInfo.outputPath(`detail-${viewport.width}-after.png`), fullPage: false });
    // Tab through native controls, checking actual hit testing rather than visibility alone.
    await dialog.getByRole('button', { name: 'Close dialog' }).focus();
    const saveButton = dialog.getByRole('button', { name: 'Save progress', exact: true });
    // Visit every in-page control through the last action. Native dialogs may
    // then hand Tab to browser chrome; that is not background-page focus.
    let reachedSave = false;
    for (let index = 0; index < 30; index++) {
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement;
        const rect = element.getBoundingClientRect();
        const y = Math.max(0, Math.min(innerHeight - 1, rect.y + rect.height / 2));
        const hit = document.elementFromPoint(rect.x + rect.width / 2, y);
        return { inside: !!element.closest('dialog'), visible: rect.bottom > 0 && rect.top < innerHeight,
          unobscured: !!hit && (element === hit || element.contains(hit)) };
      });
      expect(focus.inside).toBe(true);
      expect(focus.visible).toBe(true);
      expect(focus.unobscured).toBe(true);
      if (await saveButton.evaluate(element => element === document.activeElement)) { reachedSave = true; break; }
    }
    expect(reachedSave).toBe(true);
    await page.keyboard.press('Tab');
    const boundary = await page.evaluate(() => ({
      modal: !!document.querySelector('dialog:modal'),
      inside: !!document.activeElement?.closest('dialog'),
      browserChrome: document.activeElement === document.body && !document.hasFocus(),
    }));
    expect(boundary.modal).toBe(true);
    expect(boundary.inside || boundary.browserChrome).toBe(true);
    await page.keyboard.press('Shift+Tab');
    await expect(saveButton).toBeFocused();
    // Native modal inertness must also reject programmatic background focus.
    expect(await page.evaluate(() => {
      const background = document.querySelector<HTMLElement>('.skip-link');
      background?.focus();
      return Boolean(background) && document.activeElement !== background;
    })).toBe(true);
    await expect(saveButton).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: 'Mark complete', exact: true })).toBeFocused();
    await expandDisclosure(dialog, 'Notes & personal rating');
    await dialog.getByLabel(/Notes for next time/).fill('Keyboard-safe progress');
    await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
    await expect(dialog.getByText('Progress saved in every playlist.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'View Progress first', exact: true })).toBeFocused();
  });
}

test('duplicate search ranks suggestions and never links or selects automatically', async ({ page }) => {
  for (const title of ['Progress first', 'Progress first copy', 'Unrelated record']) {
    await (await manualAddButton(page)).click();
    const editor = page.getByRole('dialog', { name: 'Add custom title', exact: true });
    await editor.getByLabel('Title', { exact: true }).fill(title);
    await editor.getByRole('button', { name: 'Add to my library', exact: true }).click();
    await expect(editor).not.toBeVisible();
  }
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: /^My library(?: \d+ titles?)?$/, exact: true }).click();
  await page.getByRole('button', { name: 'View Progress first', exact: true }).click();
  await page.getByRole('button', { name: 'Link a duplicate title', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Link two records of the same title' });
  const selector = dialog.getByRole('combobox', { name: 'Duplicate title', exact: true });
  const confirm = dialog.getByRole('button', { name: 'Link these records', exact: true });
  await expect(confirm).toBeDisabled();
  await expect(selector.locator('option')).toHaveCount(3);
  const options = await selector.locator('option').allTextContents();
  expect(options[1]).toContain('Progress first copy');
  await dialog.getByLabel('Search duplicate titles').fill('progress copy');
  await expect(selector.locator('option')).toHaveCount(2);
  await selector.selectOption({ index: 1 });
  await expect(confirm).toBeEnabled();
  await dialog.getByLabel('Search duplicate titles').fill('unrelated');
  await expect(selector).toHaveValue('');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Search duplicate titles').fill('no such record');
  await expect(selector.locator('option')).toHaveCount(1);
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  for (const title of ['Progress first', 'Progress first copy', 'Unrelated record']) {
    await expect(page.getByRole('button', { name: `View ${title}`, exact: true })).toBeVisible();
  }
});

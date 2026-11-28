import { manualAddButton } from './helpers/manual-add';
import { expandDisclosure } from './helpers/disclosures';
import { expect, test } from '@playwright/test';
import { holdWrites, releaseWrites, type ProbeWindow } from './helpers/idb';
import { navigate } from './helpers/navigation';

const title = 'Accessible progress fixture';
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [] }));
  await context.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const fixture = window as ProbeWindow;
      fixture.writeAttempts = (fixture.writeAttempts ?? 0) + 1;
      if (fixture.failWrites) throw new DOMException('Fixture save failure', 'QuotaExceededError');
      return original.call(this, value, key);
    };
  });
  await page.goto('/');
  await (await manualAddButton(page)).click();
  const add = page.getByRole('dialog', { name: 'Add custom title', exact: true });
  await add.getByLabel('Title', { exact: true }).fill(title);
  await add.getByRole('button', { name: 'Add to my library', exact: true }).click();
  await expect(add).not.toBeVisible();
  await navigate(page, 'My library');
  await page.getByRole('button', { name: `View ${title}`, exact: true }).click();
});

test('keyboard progress save retains focus through a paused failure and retry, with no duplicate writes', async ({
  page,
}, info) => {
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  const save = dialog.getByRole('button', { name: 'Save progress', exact: true });
  await expandDisclosure(dialog, 'Notes & personal rating');
  const notes = dialog.getByLabel(/Notes for next time/);
  await notes.fill('Keep this draft after a failure');
  await page.evaluate(() => {
    (window as ProbeWindow).failWrites = true;
  });
  await holdWrites(page);
  const writesBefore = await page.evaluate(() => (window as ProbeWindow).writeAttempts);
  await save.focus();
  await page.keyboard.press('Enter');
  const saving = dialog.getByRole('button', { name: 'Saving…', exact: true });
  await expect(saving).toBeFocused();
  await expect(saving).toHaveAttribute('aria-disabled', 'true');
  await expect(notes).toHaveAttribute('readonly', '');
  // Native clicks deliberately exercise the synchronous guard, not Playwright's
  // aria-disabled actionability wait.
  await saving.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await page.keyboard.press('Enter');
  await releaseWrites(page);
  await expect(dialog.getByRole('alert')).toContainText('storage is full');
  await expect(save).toBeFocused();
  await expect(notes).toHaveValue('Keep this draft after a failure');
  expect(await page.evaluate(() => (window as ProbeWindow).writeAttempts)).toBe(writesBefore! + 1);
  await page.evaluate(() => {
    (window as ProbeWindow).failWrites = false;
  });
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('status')).toContainText('Progress saved');
  await expect(save).toBeFocused();
  expect(await page.evaluate(() => (window as ProbeWindow).writeAttempts)).toBe(writesBefore! + 2);
  await page.screenshot({ path: info.outputPath('detail-save-keyboard-focus.png') });
});

test('implicit keyboard submission keeps its field focused, and completion does not steal newer focus', async ({
  page,
}) => {
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  const count = dialog.getByLabel('Episodes finished', { exact: true });
  await count.fill('2');
  await holdWrites(page);
  await count.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Saving…', exact: true })).toBeVisible();
  await expect(count).toBeFocused();
  await expect(count).toHaveAttribute('readonly', '');
  const close = dialog.getByRole('button', { name: 'Close dialog', exact: true });
  await close.focus();
  await releaseWrites(page);
  await expect(dialog.getByRole('status')).toContainText('Progress saved');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: `View ${title}`, exact: true })).toBeFocused();
});

test('Mark complete remains a stable focus target when its action becomes unavailable', async ({
  page,
}) => {
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  const complete = dialog.getByRole('button', { name: 'Mark complete', exact: true });
  await complete.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('status')).toContainText('Progress saved');
  await expect(complete).toBeFocused();
  await expect(complete).toHaveAttribute('aria-disabled', 'true');
  const count = await page.evaluate(() => (window as ProbeWindow).writeAttempts);
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Save progress', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => (window as ProbeWindow).writeAttempts)).toBe(count);
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Save progress', exact: true })).toBeFocused();
});

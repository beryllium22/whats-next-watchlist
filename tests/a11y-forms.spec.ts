import { manualAddButton } from './helpers/manual-add';
import { expect, test, type Locator } from '@playwright/test';
import { initialState } from '../src/core/model';
import { validateBackup } from '../src/core/backup';
import { settingsCategory } from './helpers/settings';
import { navigate } from './helpers/navigation';
import { holdWrites, releaseWrites, failWrites, type ProbeWindow } from './helpers/idb';

async function addSite(dialog: Locator, name: string) {
  await dialog.getByRole('button', { name: 'Add watch site', exact: true }).click();
  await dialog.getByLabel('Site name', { exact: true }).fill(name);
  await dialog.getByLabel('Website address', { exact: true }).fill(`https://${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.example.com`);
  await dialog.getByRole('button', { name: 'Save watch site', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Add watch site', exact: true })).toBeFocused();
}
test.beforeEach(async ({ page, context }) => {
  await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [] }));
  await context.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const probe = window as ProbeWindow;
      probe.writeAttempts = (probe.writeAttempts ?? 0) + 1;
      if (probe.failWrites) throw new DOMException('Injected write failure', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await page.goto('/');
});

test('site saves retain keyboard focus while pending and do not steal newer focus', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(dialog, 'Watch sites');
  await dialog.getByRole('button', { name: 'Add watch site', exact: true }).click();
  await dialog.getByLabel('Site name', { exact: true }).fill('First site');
  await dialog.getByLabel('Website address', { exact: true }).fill('https://example.com');
  const submit = dialog.locator(
    '.watch-site-editor button[type="submit"], .watch-site-editor button:not([type])',
  );
  await holdWrites(page);
  await submit.focus();
  await page.keyboard.press('Enter');
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
  await expect(submit).toBeFocused();
  await page.keyboard.press('Enter'); // guard duplicate keyboard activation
  await page.keyboard.press('Tab');
  const cancel = dialog
    .locator('.watch-site-editor')
    .getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancel).toBeFocused();
  // Move to a persistent control: completion must not override this choice.
  const category = dialog
    .getByRole('navigation', { name: 'Settings categories' })
    .getByRole('button', { name: 'Watch sites', exact: true });
  await category.focus();
  const before = await page.evaluate(() => (window as ProbeWindow).writeAttempts ?? 0);
  await releaseWrites(page);
  await expect(dialog.getByText('Watch site saved.', { exact: true })).toBeVisible();
  await expect(category).toBeFocused();
  expect(await page.evaluate(() => (window as ProbeWindow).writeAttempts)).toBe(before + 1);
});

test('site URL validation is associated with the offending input; failed removal retains focus and retries to next row', async ({
  page,
}, testInfo) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(dialog, 'Watch sites');
  await addSite(dialog, 'First site');
  await addSite(dialog, 'Second site');
  await dialog.getByRole('button', { name: 'Edit First site', exact: true }).click();
  const url = dialog.getByLabel('Website address', { exact: true });
  await url.fill('javascript:alert(1)');
  await dialog.getByRole('button', { name: 'Save watch site', exact: true }).click();
  await expect(url).toHaveAttribute('aria-invalid', 'true');
  await expect(url).toHaveAccessibleDescription(/.+/);
  await expect(dialog.getByLabel(/Search address/)).toHaveAttribute('aria-invalid', 'false');
  await dialog
    .locator('.watch-site-editor')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await dialog.getByRole('button', { name: 'Remove First site', exact: true }).click();
  const remove = dialog.getByRole('button', { name: 'Remove site', exact: true });
  await failWrites(page, true);
  await remove.click();
  await expect(dialog.getByRole('alert').filter({ hasText: 'storage is full' })).toBeVisible();
  await expect(remove).toBeFocused();
  await failWrites(page, false);
  await holdWrites(page);
  await remove.click();
  await expect(remove).toHaveAttribute('aria-disabled', 'true');
  await expect(remove).toBeFocused();
  await releaseWrites(page);
  await expect(
    dialog.getByRole('button', { name: 'Prefer Second site', exact: true }),
  ).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('site-removal-focus.png'), fullPage: false });
  await dialog.getByRole('button', { name: 'Remove Second site', exact: true }).click();
  await dialog.getByRole('button', { name: 'Remove site', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Add watch site', exact: true })).toBeFocused();
});

test('playlist creation and destructive confirmation retain focus through delayed writes and retry', async ({
  page,
}) => {
  await page.locator('.catalog-getting-started > summary').click();
  await page
    .getByRole('region', { name: 'Get started', exact: true })
    .getByRole('button', { name: 'Create a playlist', exact: true })
    .click();
  const editor = page.getByRole('dialog', { name: 'New playlist', exact: true });
  await editor.getByLabel('Playlist name', { exact: true }).fill('Focus queue');
  const create = editor.locator('.dialog-actions .primary');
  await holdWrites(page);
  await create.click();
  await expect(create).toBeFocused();
  await expect(create).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await releaseWrites(page);
  await expect(editor).toBeHidden();
  await page.getByRole('button', { name: 'Delete playlist', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Delete “Focus queue”?', exact: true });
  const remove = confirmation.locator('.dialog-actions .danger');
  await failWrites(page, true);
  await remove.click();
  await expect(confirmation.getByRole('alert')).toContainText('storage is full');
  await expect(remove).toBeFocused();
  await failWrites(page, false);
  await holdWrites(page);
  await remove.click();
  await expect(remove).toBeFocused();
  await expect(remove).toHaveAttribute('aria-disabled', 'true');
  await releaseWrites(page);
  await expect(confirmation).toBeHidden();
});

test('playlist quick-create preserves newer search focus and checkbox toggles retain focus while saving', async ({ page }) => {
  await (await manualAddButton(page)).click();
  const custom = page.getByRole('dialog', { name: 'Add custom title', exact: true });
  await custom.getByLabel('Title', { exact: true }).fill('Focus title');
  await custom.getByRole('button', { name: 'Add to my library', exact: true }).click();
  await expect(custom).toBeHidden();
  await navigate(page, 'My library');
  await page.getByRole('button', { name: 'View Focus title', exact: true }).click();
  await page.getByRole('dialog', { name: 'Focus title', exact: true }).getByRole('button', { name: 'Manage playlists', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Add to playlists', exact: true });
  await picker.getByRole('button', { name: 'New playlist', exact: true }).click();
  await picker.getByLabel('Playlist name', { exact: true }).fill('New focus queue');
  await holdWrites(page);
  const create = picker.locator('.quick-playlist-form .primary');
  await create.click();
  await expect(create).toBeFocused();
  await expect(create).toHaveAttribute('aria-disabled', 'true');
  const search = picker.getByLabel('Find a playlist', { exact: true });
  await search.focus();
  await releaseWrites(page);
  await expect(picker.getByRole('status')).toContainText('Created New focus queue');
  await expect(search).toBeFocused();
  const checkbox = picker.getByRole('checkbox', { name: 'New focus queue', exact: true });
  await expect(checkbox).toBeChecked();
  await holdWrites(page);
  await checkbox.focus();
  await page.keyboard.press('Space');
  await expect(checkbox).toBeFocused();
  await expect(checkbox).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Space'); // guarded repeat cannot enqueue a second toggle
  await releaseWrites(page);
  await expect(checkbox).not.toBeChecked();
  await expect(checkbox).toBeFocused();
});

test('title-link errors describe the input and removal returns focus without stealing newer focus', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(settings, 'Watch sites');
  await addSite(settings, 'Example');
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await (await manualAddButton(page)).click();
  const custom = page.getByRole('dialog', { name: 'Add custom title', exact: true });
  await custom.getByLabel('Title', { exact: true }).fill('Link focus');
  await custom.getByRole('button', { name: 'Add to my library', exact: true }).click();
  await expect(custom).toBeHidden();
  await navigate(page, 'My library');
  await page.getByRole('button', { name: 'View Link focus', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'Link focus', exact: true });
  const panel = detail.getByRole('region', { name: 'Where to watch', exact: true });
  await panel.locator('summary').click();
  const input = panel.getByLabel('Title link', { exact: true });
  const save = panel.getByRole('button', { name: 'Save title link', exact: true });
  await input.fill('javascript:alert(1)');
  await save.click();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(input).toHaveAccessibleDescription(/.+/);
  await input.fill('https://example.example.com/title');
  await failWrites(page, true);
  await save.click();
  await expect(panel.getByRole('alert')).toContainText('storage is full');
  await expect(input).toHaveAttribute('aria-invalid', 'false');
  await expect(save).toBeFocused();
  await failWrites(page, false);
  await save.click();
  const remove = panel.getByRole('button', { name: 'Remove title link', exact: true });
  await expect(remove).toBeVisible();
  await holdWrites(page);
  await remove.click();
  await expect(remove).toHaveAttribute('aria-disabled', 'true');
  await expect(remove).toBeFocused();
  await releaseWrites(page);
  await expect(remove).toBeHidden();
  await expect(input).toBeFocused();
  await input.fill('https://example.example.com/title');
  await save.click();
  await expect(remove).toBeVisible();
  await holdWrites(page);
  await remove.click();
  const manage = panel.getByRole('button', { name: 'Manage watch sites', exact: true });
  await manage.focus();
  await releaseWrites(page);
  await expect(remove).toBeHidden();
  await expect(manage).toBeFocused();
});

test('saving the hundredth site focuses its row when Add becomes unavailable', async ({ page }) => {
  await expect(page.getByRole('searchbox', { name: 'Search catalog', exact: true })).toBeVisible();
  // Validate with the production import/load validator before injecting fixture data.
  const fixture = initialState();
  fixture.watchSites = { sites: Array.from({ length: 99 }, (_, index) => ({ id: `site:fixture-${index}`, name: `Site ${index}`, url: `https://site-${index}.example.com/` })), links: [], preferredSiteId: null };
  fixture.revision += 1;
  const validated = validateBackup(fixture);
  await page.evaluate((state) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('whats-next-library', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('library', 'readwrite');
      tx.objectStore('library').put(state, 'current');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), validated);
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(settings, 'Watch sites');
  await settings.getByRole('button', { name: 'Add watch site', exact: true }).click();
  await settings.getByLabel('Site name', { exact: true }).fill('Hundredth');
  await settings.getByLabel('Website address', { exact: true }).fill('https://hundredth.example.com');
  await settings.getByRole('button', { name: 'Save watch site', exact: true }).click();
  await expect(settings.getByRole('button', { name: 'Add watch site', exact: true })).toBeDisabled();
  await expect(settings.getByRole('button', { name: 'Prefer Hundredth', exact: true })).toBeFocused();
});

test('site editor returns focus at commit even when animation frames are withheld', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(dialog, 'Watch sites');
  await dialog.getByRole('button', { name: 'Add watch site', exact: true }).click();
  await dialog.getByLabel('Site name', { exact: true }).fill('Commit focus');
  await dialog.getByLabel('Website address', { exact: true }).fill('https://commit.example.com');
  await holdWrites(page);
  const submit = dialog.locator('.watch-site-editor .primary');
  await submit.click();
  await expect(submit).toHaveAttribute('aria-disabled', 'true');
  await expect(submit).toBeFocused();
  // Deterministically separate React's commit from animation-frame callbacks.
  // The old one-shot RAF could run before its destination mounted; completion
  // must instead attach focus to the committed editor-to-list transition.
  await page.evaluate(() => {
    const original = window.requestAnimationFrame;
    const pending: FrameRequestCallback[] = [];
    Object.assign(window, { restoreFocusTestFrames: () => {
      window.requestAnimationFrame = original;
      pending.forEach((callback) => original(callback));
    } });
    window.requestAnimationFrame = (callback) => { pending.push(callback); return pending.length; };
  });
  try {
    await releaseWrites(page);
    await expect(dialog.getByRole('button', { name: 'Add watch site', exact: true })).toBeFocused();
  } finally {
    await page.evaluate(() => {
      const probe = window as Window & { restoreFocusTestFrames?: () => void };
      probe.restoreFocusTestFrames?.();
      delete probe.restoreFocusTestFrames;
    });
  }
});

for (const editor of ['custom title', 'bulk playlist'] as const) {
  test(`${editor} keeps submit focus through a failed save and guarded pending retry`, async ({ page }) => {
    await (await manualAddButton(page)).click();
    const custom = page.getByRole('dialog', { name: 'Add custom title', exact: true });
    await expect(custom.locator('.dialog-actions .primary')).toBeDisabled();
    await custom.getByLabel('Title', { exact: true }).fill('Interrupted title');
    await custom.getByLabel('Description', { exact: false }).fill('Keep this draft');
    if (editor === 'bulk playlist') {
      await custom.getByRole('button', { name: 'Add to my library', exact: true }).click();
      await expect(custom).toBeHidden();
      await navigate(page, 'My library');
      await page.getByRole('button', { name: 'Select titles', exact: true }).click();
      await page.getByRole('checkbox', { name: 'Select Interrupted title', exact: true }).check();
      await page.getByRole('button', { name: 'Add to playlist', exact: true }).click();
    }
    const dialog = editor === 'custom title' ? custom : page.getByRole('dialog', { name: 'Add selected titles to a playlist', exact: true });
    if (editor === 'bulk playlist') {
      await dialog.getByRole('button', { name: 'New playlist', exact: true }).click();
      await expect(dialog.locator('.dialog-actions .primary')).toBeDisabled();
      await dialog.getByLabel('Playlist name', { exact: true }).fill('Interrupted queue');
    }
    const input = dialog.getByLabel(editor === 'custom title' ? 'Title' : 'Playlist name', { exact: true });
    const submit = dialog.locator('.dialog-actions .primary');
    const before = await page.evaluate(() => (window as ProbeWindow).writeAttempts ?? 0);
    await failWrites(page, true);
    await submit.focus();
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('alert')).toContainText('storage is full');
    await expect(submit).toBeFocused();
    await expect(submit).toHaveAttribute('aria-disabled', 'false');
    await expect(input).toHaveValue(editor === 'custom title' ? 'Interrupted title' : 'Interrupted queue');
    if (editor === 'custom title') await expect(dialog.getByLabel('Description', { exact: false })).toHaveValue('Keep this draft');
    else await expect(dialog).toContainText('1 selected.');
    expect(await page.evaluate(() => (window as ProbeWindow).writeAttempts)).toBe(before + 1);

    await failWrites(page, false);
    await holdWrites(page);
    try {
      await page.keyboard.press('Enter');
      await expect(submit).toHaveAttribute('aria-disabled', 'true');
      await expect(submit).toBeFocused();
      // Native disabled fields stay locked, but the guarded submit retains focus.
      await expect(input).toBeDisabled();
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      // Dispatch directly as well: Playwright correctly refuses a normal click on aria-disabled.
      await submit.dispatchEvent('click');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Keep editing', exact: true })).toHaveCount(0);
    } finally {
      await releaseWrites(page);
    }
    await expect(dialog).toBeHidden(); // successful completion never asks to discard
    expect(await page.evaluate(() => (window as ProbeWindow).writeAttempts)).toBe(before + 2);
    await page.reload();
    if (editor === 'bulk playlist') {
      await navigate(page, 'Playlists');
      const playlist = page.locator('.playlist-card').filter({ hasText: 'Interrupted queue' });
      await expect(playlist).toHaveCount(1);
      await playlist.click();
    } else await navigate(page, 'My library');
    await expect(page.getByTestId('media-card')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'View Interrupted title', exact: true })).toBeVisible();
  });
}

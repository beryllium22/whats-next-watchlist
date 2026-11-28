import { expandDisclosure } from './helpers/disclosures';
import { settingsCategory } from './helpers/settings';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const shows = [1, 2, 3].map((id) => ({
  id,
  name: `Fixture Show ${id}`,
  genres: ['Drama'],
  summary: '<p>A test series.</p>',
  rating: { average: 8 },
  image: null,
  premiered: '2020-01-01',
  status: 'Running',
}));
async function nav(page: Page, name: string) {
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', {
      name: name === 'My library' ? /^My library(?: \d+ titles?)?$/ : name,
      exact: true,
    })
    .click();
}
async function progress(page: Page, count = '3') {
  await page
    .getByRole('button', { name: 'Add Fixture Show 1 to Watch later', exact: true })
    .click();
  await page.getByRole('button', { name: 'View Fixture Show 1', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Fixture Show 1', exact: true });
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByLabel('Episodes finished', { exact: false }).fill(count);
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByLabel('Last season', { exact: true }).fill('2');
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByLabel('Last episode', { exact: true }).fill('3');
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByLabel(/Paused at minute/).fill('12.5');
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
}
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*' };
    if (url.pathname === '/shows') return route.fulfill({ headers, json: shows });
    if (url.pathname === '/search/shows')
      return route.fulfill({
        headers,
        json: shows
          .filter((s) =>
            s.name.toLowerCase().includes((url.searchParams.get('q') ?? '').toLowerCase()),
          )
          .map((show) => ({ score: 1, show })),
      });
    const show = shows.find((s) => url.pathname === `/shows/${s.id}`);
    return route.fulfill({ headers, json: { ...show, _embedded: { episodes: [] } } });
  });
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: 'View Fixture Show 1', exact: true }),
  ).toBeVisible();
});

test('Continue watching shows the saved bookmark and Undo restores the prior record', async ({
  page,
}) => {
  await progress(page);
  await nav(page, 'Continue watching');
  await expect(page.getByRole('heading', { name: 'Continue watching', exact: true })).toBeVisible();
  await page.keyboard.press('Control+/');
  await expect(page.getByRole('searchbox', { name: 'Search currently watching' })).toBeFocused();
  const card = page.getByTestId('resume-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Saved bookmark: S2 · E3 · Paused at 12.5 min');
  await expect(card).toContainText('3 episodes logged');
  await page.getByRole('button', { name: 'Undo progress', exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Your next episode starts here' })).toBeVisible();
  await nav(page, 'My library');
  await expect(page.getByTestId('media-card')).toContainText('Plan to watch');
  await page.reload();
  await nav(page, 'Continue watching');
  await expect(page.getByTestId('resume-card')).toHaveCount(0);
});

test('search shortcut leaves bare keys, editable fields, IME and views without search alone', async ({
  page,
}) => {
  const search = page.getByRole('searchbox', { name: 'Search catalog', exact: true });
  const main = page.getByRole('main');
  await main.focus();
  await page.keyboard.press('/');
  await expect(main).toBeFocused();
  await page.keyboard.press('Control+/');
  await expect(search).toBeFocused();
  await expect(search).toHaveAttribute('aria-keyshortcuts', 'Control+/ Meta+/');

  for (const composing of [true, false]) {
    expect(await page.evaluate((isComposing) => {
      const target = document.createElement('div');
      target.tabIndex = 0;
      target.contentEditable = isComposing ? 'false' : 'true';
      const child = document.createElement('span');
      target.append(child);
      document.body.append(target);
      target.focus();
      const untouched = child.dispatchEvent(new KeyboardEvent('keydown', {
        key: '/', ctrlKey: true, isComposing, bubbles: true, cancelable: true,
      }));
      const stays = document.activeElement === target;
      target.remove();
      return untouched && stays;
    }, composing)).toBe(true);
  }

  await nav(page, 'Playlists');
  await expect(search).toHaveCount(0);
  await main.focus();
  expect(await main.evaluate((element) => element.dispatchEvent(new KeyboardEvent('keydown', {
    key: '/', ctrlKey: true, bubbles: true, cancelable: true,
  })))).toBe(true);
  await expect(main).toBeFocused();
});

test('bulk select counts rendered titles rather than all fetched titles', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  const moreShows = Array.from({ length: 31 }, (_, index) => ({
    ...shows[0], id: index + 1, name: `Fixture Show ${index + 1}`,
  }));
  await page.route('https://api.tvmaze.com/shows?*', async (route) => {
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: moreShows });
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'View Fixture Show 1', exact: true })).toBeVisible();
  await expect(page.getByTestId('media-card')).toHaveCount(24);
  await page.getByRole('button', { name: 'Select titles', exact: true }).click();
  await page.getByRole('button', { name: 'Select 24 shown titles', exact: true }).click();
  await expect(page.getByText('24 selected', { exact: true })).toBeVisible();
});

test('bulk playlist creation adds every selected title without changing saved progress', async ({
  page,
}) => {
  await progress(page);
  await page.getByRole('button', { name: 'Select titles', exact: true }).click();
  await page.getByRole('button', { name: 'Select 3 shown titles', exact: true }).click();
  await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add to playlist', exact: true }).click();
  const dialog = page.getByRole('dialog', {
    name: 'Add selected titles to a playlist',
    exact: true,
  });
  await dialog.getByRole('button', { name: 'New playlist', exact: true }).click();
  await dialog.getByLabel('Playlist name', { exact: true }).fill('Weekend batch');
  await dialog.getByRole('button', { name: 'Create playlist & add titles', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await nav(page, 'Playlists');
  await page.locator('.playlist-card').filter({ hasText: 'Weekend batch' }).click();
  await expect(page.getByTestId('media-card')).toHaveCount(3);
  await page.getByRole('button', { name: 'View Fixture Show 1', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'Fixture Show 1', exact: true });
  await expect(detail.getByLabel('Episodes finished', { exact: false })).toHaveValue('3');
  await expect(detail.getByLabel('Last season', { exact: true })).toHaveValue('2');
  await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.reload();
  await nav(page, 'My library');
  await expect(page.getByTestId('media-card')).toHaveCount(3);
});

test('selection survives a canceled destination and clears when the search changes', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Select titles', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select Fixture Show 1', exact: true }).check();
  await page.getByRole('button', { name: 'Add to playlist', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText('1 selected', { exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search catalog', exact: true }).fill('Show 2');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await expect(page.getByRole('checkbox', { name: /^Select Fixture/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Select titles', exact: true }).click();
  await expect(page.getByText('0 selected', { exact: true })).toBeVisible();
});

test('preferred-site shortcut opens externally without advancing the bookmark and fits small-desktop', async ({
  context,
  page,
}) => {
  let visits = 0;
  await context.route('https://watch.example/**', (route) => {
    visits += 1;
    return route.fulfill({
      contentType: 'text/html',
      body: '<title>Fixture viewing website</title>',
    });
  });
  await progress(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settingsCategory(settings, 'Watch sites');
  const manager = settings.getByRole('region', { name: 'Watch sites', exact: true });
  await manager.getByRole('button', { name: 'Add watch site', exact: true }).click();
  await manager.getByLabel('Site name', { exact: true }).fill('My player');
  await manager.getByLabel('Website address', { exact: true }).fill('watch.example');
  await manager.getByLabel(/Search address/).fill('https://watch.example/search?q={title}');
  await manager.getByRole('button', { name: 'Save watch site', exact: true }).click();
  await expect(manager.getByText('Watch site saved.', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await nav(page, 'Continue watching');
  const link = page.getByRole('link', { name: 'Search My player for Fixture Show 1', exact: true });
  await expect(link).toHaveAttribute('href', 'https://watch.example/search?q=Fixture%20Show%201');
  expect(visits).toBe(0);
  const popupPromise = context.waitForEvent('page');
  await link.click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL('https://watch.example/search?q=Fixture%20Show%201');
  await popup.close();
  await expect(page.getByTestId('resume-card')).toContainText('3 episodes logged');
  expect(visits).toBe(1);
  await page.setViewportSize({ width: 760, height: 844 });
  const size = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(size.content).toBeLessThanOrEqual(size.viewport + 1);
  await page.screenshot({ path: 'test-results/continue-watching-small-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: 'test-results/continue-watching-desktop.png', fullPage: true });
});

for (const dismissal of ['Escape', 'Close dialog', 'Cancel'] as const) {
  test(`bulk named draft survives ${dismissal} and Keep editing, then discards without losing selection`, async ({ page }) => {
    await page.getByRole('button', { name: 'Select titles', exact: true }).click();
    const selected = page.getByRole('checkbox', { name: 'Select Fixture Show 1', exact: true });
    await selected.check();
    const open = page.getByRole('button', { name: 'Add to playlist', exact: true });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Add selected titles to a playlist', exact: true });
    await dialog.getByRole('button', { name: 'New playlist', exact: true }).click();
    const name = dialog.getByLabel('Playlist name', { exact: true });
    await name.fill('Unsaved weekend');
    // A hidden new-name draft is still unsaved when switching destinations.
    let destination = '';
    // getByLabel includes the option text inside this wrapping label.
    const choice = dialog.getByRole('combobox').and(dialog.getByLabel('Choose playlist'));
    if (dismissal === 'Cancel') {
      await dialog.getByRole('button', { name: 'Existing playlist', exact: true }).click();
      await expect(choice).toHaveCount(1);
      await expect(choice).toBeVisible();
      destination = await choice.inputValue();
    }
    const dismiss = async () => {
      if (dismissal === 'Escape') { await name.focus(); await page.keyboard.press('Escape'); }
      else await dialog.getByRole('button', { name: dismissal, exact: true }).click();
    };
    await dismiss();
    const keep = dialog.getByRole('button', { name: 'Keep editing', exact: true });
    await expect(keep).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(keep).toBeFocused();
    await keep.click();
    if (dismissal === 'Cancel') {
      await expect(choice).toBeVisible();
      await expect(choice).toHaveValue(destination);
      await dialog.getByRole('button', { name: 'New playlist', exact: true }).click();
    }
    await expect(name).toHaveValue('Unsaved weekend');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expect(dialog).toContainText('1 selected.');
    await dismiss();
    await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(selected).toBeChecked();
    await expect(page.getByText('1 selected', { exact: true })).toBeVisible();
    await expect(open).toBeFocused();
    await open.click();
    await dialog.getByRole('button', { name: 'New playlist', exact: true }).click();
    await expect(dialog.getByLabel('Playlist name', { exact: true })).toHaveValue('');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden(); // blank drafts close without a prompt
    await nav(page, 'Playlists');
    await expect(page.locator('.playlist-card').filter({ hasText: 'Unsaved weekend' })).toHaveCount(0);
  });
}

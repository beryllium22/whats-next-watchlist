import { manualAddButton } from './helpers/manual-add';
import { expandDisclosure } from './helpers/disclosures';
import { navigate } from './helpers/navigation';
import { settingsCategory, settingsRecovery } from './helpers/settings';
import { expect, test } from '@playwright/test';
import type { BrowserContext, Download, Page } from '@playwright/test';

// Provider-shaped fixtures are served only by these tests. Production has no demo
// library, ratings, watch history or credentials, and the tests call no live APIs.
const shows = [
  {
    id: 1,
    name: 'Under the Dome',
    genres: ['Drama', 'Science-Fiction', 'Thriller'],
    premiered: '2013-06-24',
    status: 'Ended',
    averageRuntime: 60,
    weight: 100,
    summary: '<p>A small town is suddenly sealed beneath a mysterious dome.</p>',
    image: { medium: 'https://static.tvmaze.com/uploads/images/medium_portrait/0/1.jpg' },
    rating: { average: 6.5 },
    externals: { imdb: 'tt1553656', thetvdb: 264492 },
  },
  {
    id: 2,
    name: 'Person of Interest',
    genres: ['Drama', 'Crime', 'Science-Fiction'],
    premiered: '2011-09-22',
    status: 'Ended',
    averageRuntime: 60,
    weight: 90,
    summary: '<p>A programmer and a former intelligence operative prevent violent crimes.</p>',
    image: { medium: 'https://static.tvmaze.com/uploads/images/medium_portrait/0/2.jpg' },
    rating: { average: 8.7 },
    externals: { imdb: 'tt1839578', thetvdb: 248742 },
  },
  {
    id: 3,
    name: 'Cowboy Bebop',
    genres: ['Anime', 'Action', 'Science-Fiction'],
    premiered: '1998-04-03',
    status: 'Ended',
    averageRuntime: 25,
    weight: 80,
    summary: '<p>A crew of bounty hunters travels through the solar system.</p>',
    image: { medium: 'https://static.tvmaze.com/uploads/images/medium_portrait/0/3.jpg' },
    rating: { average: 8.9 },
    externals: { imdb: 'tt0213338', thetvdb: 76885 },
  },
];

async function mockCatalog(context: BrowserContext) {
  await context.route('https://api.tvmaze.com/**', async (route) => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin': '*' };
    if (url.pathname === '/shows') {
      if ((url.searchParams.get('page') ?? '0') !== '0')
        return route.fulfill({ status: 404, headers, json: {} });
      return route.fulfill({ headers, json: shows });
    }
    if (url.pathname === '/search/shows') {
      const query = (url.searchParams.get('q') ?? '').toLowerCase();
      return route.fulfill({
        headers,
        json: shows
          .filter((show) => show.name.toLowerCase().includes(query))
          .map((show) => ({ score: 1, show })),
      });
    }
    const id = Number(url.pathname.match(/^\/shows\/(\d+)$/)?.[1]);
    const show = shows.find((show) => show.id === id);
    if (show)
      return route.fulfill({
        headers,
        json: {
          ...show,
          _embedded: {
            episodes: Array.from({ length: 39 }, (_, index) => ({
              id: id * 1000 + index + 1,
              season: Math.floor(index / 13) + 1,
              number: (index % 13) + 1,
              name: index === 0 ? 'Pilot' : `Episode ${(index % 13) + 1}`,
            })),
          },
        },
      });
    return route.fulfill({ status: 404, headers, json: {} });
  });
  await context.route('https://api.themoviedb.org/**', (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { results: [], page: 1, total_pages: 0 },
    }),
  );
  await context.route(/https:\/\/(static\.tvmaze\.com|image\.tmdb\.org)\//, (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/7x8AAAAASUVORK5CYII=',
        'base64',
      ),
    }),
  );
}


const titleCard = (page: Page, title = 'Under the Dome') =>
  page
    .getByTestId('media-card')
    .filter({ has: page.getByRole('button', { name: `View ${title}`, exact: true }) });

async function addShow(page: Page, title = 'Under the Dome') {
  await page.getByRole('button', { name: `Add ${title} to Watch later`, exact: true }).click();
  await expect(
    page.getByRole('button', { name: `Manage playlists for ${title}`, exact: true }),
  ).toBeVisible();
}

async function settings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  return page.getByRole('dialog', { name: 'Settings' });
}

async function readDownload(download: Download): Promise<string> {
  const stream = await download.createReadStream();
  if (!stream) throw new Error('The backup download did not produce a readable file.');
  const chunks: Buffer[] = [];
  for await (const chunk of stream)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

test.beforeEach(async ({ context, page }) => {
  await mockCatalog(context);
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: 'View Under the Dome', exact: true }),
  ).toBeVisible();
});

test('one watch record follows a title across playlists, reloads and playlist deletion', async ({
  page,
}) => {
  await navigate(page, 'My library');
  await expect(page.getByTestId('media-card')).toHaveCount(0);
  await expect(page.getByText('0 titles', { exact: true })).toBeVisible();
  await navigate(page, 'Watch history');
  await expect(page.getByText('No watch history yet', { exact: true })).toBeVisible();
  await navigate(page, 'Discover');
  await expect(titleCard(page).getByText('6.5', { exact: true })).toBeVisible();
  await expect(titleCard(page).locator('img')).toHaveAttribute('src', shows[0].image.medium);
  await addShow(page);

  await page.getByRole('button', { name: 'Manage playlists for Under the Dome', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Add to playlists' })
    .getByRole('button', { name: 'New playlist' })
    .click();
  const picker = page.getByRole('dialog', { name: 'Add to playlists' });
  await picker.getByLabel('Playlist name', { exact: true }).fill('Weekend sci-fi');
  await picker.getByRole('button', { name: 'Create & add title', exact: true }).click();
  await expect(picker.getByRole('checkbox', { name: 'Weekend sci-fi', exact: true })).toBeChecked();
  await picker.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: /^Weekend sci-fi/ }).click();
  await expect(page.getByRole('heading', { name: 'Weekend sci-fi', exact: true })).toBeVisible();
  await expect(titleCard(page)).toBeVisible();

  await page.getByRole('button', { name: 'View Under the Dome', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'Under the Dome', exact: true });
  await detail.getByText('About this title', { exact: true }).click();
  await expect(
    detail.getByText('A small town is suddenly sealed beneath a mysterious dome.', { exact: true }),
  ).toBeVisible();
  await expandDisclosure(detail, 'Adjust count & bookmark');
  await detail.getByLabel('Last season', { exact: true }).fill('2');
  await expandDisclosure(detail, 'Adjust count & bookmark');
  await detail.getByLabel('Last episode you finished', { exact: true }).selectOption('14');
  await expect(detail.getByLabel('Episodes finished', { exact: false })).toHaveValue('15');
  await expect(detail.getByLabel('Last season', { exact: true })).toHaveValue('2');
  await expect(detail.getByLabel('Last episode', { exact: true })).toHaveValue('2');
  await expandDisclosure(detail, 'Adjust count & bookmark');
  await detail.getByLabel(/Paused at minute/).fill('12.5');
  await detail.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(detail.getByText('Progress saved in every playlist.')).toBeVisible();
  await detail.getByRole('button', { name: 'Mark complete', exact: true }).click();
  await expect(detail.getByRole('combobox', { name: 'Watch status', exact: true })).toHaveValue(
    'completed',
  );
  await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(titleCard(page).getByText('Completed', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Watch later/ }).click();
  await expect(titleCard(page).getByText('Completed', { exact: true })).toBeVisible();

  await page.reload();
  await navigate(page, 'Playlists');
  const collections = page.locator('.playlist-card');
  await expect(collections.filter({ hasText: 'Watch later' })).toContainText('1 completed');
  await expect(collections.filter({ hasText: 'Weekend sci-fi' })).toContainText('1 completed');
  await collections.filter({ hasText: 'Weekend sci-fi' }).click();
  await page.getByRole('button', { name: 'Delete playlist', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete playlist', exact: true })
    .click();
  await expect(page.locator('.playlist-card').filter({ hasText: 'Weekend sci-fi' })).toHaveCount(0);
  await navigate(page, 'Watch history');
  await expect(page.getByText('Marked complete', { exact: false })).toBeVisible();
  await navigate(page, 'My library');
  await expect(titleCard(page).getByText('Completed', { exact: true })).toBeVisible();
  await expect(titleCard(page).getByText('Finished · 39 / 39 episodes', { exact: true })).toBeVisible();
});

test('custom entries export without session credentials and an invalid restore changes nothing', async ({
  page,
}) => {
  await (await manualAddButton(page)).click();
  const custom = page.getByRole('dialog', { name: 'Add custom title' });
  await custom.getByLabel('Title', { exact: true }).fill('My security video course');
  await custom.getByLabel(/Total episodes \/ parts/).fill('12');
  await custom.getByLabel(/Description/).fill('A manually tracked course.');
  await custom.getByRole('button', { name: 'Add to my library', exact: true }).click();
  await expect(custom).not.toBeVisible();
  await navigate(page, 'My library');
  await expect(titleCard(page, 'My security video course')).toBeVisible();
  const dialog = await settings(page);
  const token = 'fixture-session-token-not-a-real-credential';
  await settingsCategory(dialog, 'Catalogs & ratings');
  await dialog.getByLabel(/TMDB API Read Access Token/).fill(token);
  await dialog.getByRole('button', { name: 'Connect TMDB', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await settingsRecovery(dialog);
  await dialog.getByRole('button', { name: 'Export backup', exact: true }).click();
  const exported = await readDownload(await downloadPromise);
  expect(exported).not.toContain(token);
  const backup = JSON.parse(exported);
  expect(backup.version).toBe(2);
  expect(Object.keys(backup.media)).toHaveLength(1);
  expect(Object.values(backup.media)[0]).toMatchObject({
    title: 'My security video course',
    provider: 'custom',
    totalEpisodes: 12,
  });
  expect(Object.keys(backup)).not.toContain('token');

  await dialog.getByLabel('Import backup file', { exact: true }).setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"version":999}'),
  });
  await expect(dialog.getByRole('button', { name: 'Replace from backup', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toContainText('unsupported version');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(titleCard(page, 'My security video course')).toBeVisible();
  await page.reload();
  const reopened = await settings(page);
  await settingsCategory(reopened, 'Catalogs & ratings');
  await expect(reopened.getByLabel(/TMDB API Read Access Token/)).toHaveValue('');
  await reopened.getByRole('button', { name: 'Done', exact: true }).click();
  await navigate(page, 'My library');
  await expect(titleCard(page, 'My security video course')).toBeVisible();
});

test('keyboard discovery and dialogs preserve focus without adding an unrelated title to a new list', async ({
  page,
}) => {
  await page.keyboard.press('Control+/');
  await expect(page.getByRole('searchbox', { name: 'Search catalog' })).toBeFocused();
  await page.getByRole('searchbox', { name: 'Search catalog' }).fill('Under');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  const trigger = page.getByRole('button', { name: 'View Under the Dome', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Under the Dome', exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await page.getByRole('button', { name: 'Create playlist', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'New playlist' });
  await expect(editor.getByLabel('Playlist name', { exact: true })).toBeFocused();
  await editor.getByLabel('Playlist name', { exact: true }).fill('An intentionally empty list');
  await editor.getByRole('button', { name: 'Create playlist', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'An intentionally empty list', exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId('media-card')).toHaveCount(0);
});

test('small-desktop navigation and forms fit the screen', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 844 });
  const noOverflow = async () => {
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport + 1);
  };
  await noOverflow();
  await navigate(page, 'My library');
  await expect(page.getByRole('heading', { name: 'My library', exact: true })).toBeVisible();
  await noOverflow();
  await (await manualAddButton(page)).click();
  const dialog = page.getByRole('dialog', { name: 'Add custom title' });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(761);
  await dialog.getByLabel('Title', { exact: true }).fill('A small-desktop watchlist item');
  await dialog.getByRole('button', { name: 'Add to my library', exact: true }).click();
  await expect(titleCard(page, 'A small-desktop watchlist item')).toBeVisible();
  await noOverflow();
  await navigate(page, 'Milestones');
  await expect(
    page.getByRole('heading', { name: 'Milestones', exact: true }),
  ).toBeVisible();
  await noOverflow();
});

test('the installed production shell reloads offline and still saves manual progress', async ({
  context,
  page,
}) => {
  await addShow(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
  await context.route('https://api.tvmaze.com/**', (route) => route.abort('internetdisconnected'));
  await context.setOffline(true);
  await page.reload();
  await navigate(page, 'My library');
  await expect(titleCard(page)).toBeVisible();
  await expect(page.getByText('Offline · your library is ready', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View Under the Dome', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Under the Dome', exact: true });
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByLabel('Episodes finished', { exact: false }).fill('3');
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByLabel('Last season', { exact: true }).fill('1');
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByLabel('Last episode', { exact: true }).fill('3');
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.reload();
  await navigate(page, 'My library');
  await expect(titleCard(page).getByText('Watching', { exact: true })).toBeVisible();
  await expect(titleCard(page).getByText('3 episodes', { exact: true })).toBeVisible();
});

test('two open windows retain concurrent additions and receive each other’s progress', async ({
  context,
  page,
}) => {
  const other = await context.newPage();
  await other.goto('/');
  await expect(
    other.getByRole('button', { name: 'View Person of Interest', exact: true }),
  ).toBeVisible();
  await Promise.all([addShow(page, 'Under the Dome'), addShow(other, 'Person of Interest')]);
  await Promise.all([navigate(page, 'My library'), navigate(other, 'My library')]);
  await expect(page.getByTestId('media-card')).toHaveCount(2);
  await expect(other.getByTestId('media-card')).toHaveCount(2);
  await page.getByRole('button', { name: 'View Under the Dome', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Under the Dome', exact: true });
  await expandDisclosure(dialog, 'Adjust count & bookmark');
  await dialog.getByLabel('Last episode you finished', { exact: true }).selectOption('1');
  await dialog.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(dialog.getByText('Progress saved in every playlist.')).toBeVisible();
  await expect(titleCard(other).getByText('Watching', { exact: true })).toBeVisible();
  await expect(titleCard(other).getByText('2 / 39 episodes', { exact: true })).toBeVisible();
  await other.close();
});

test('a later cross-provider identity adopts the existing completed record without a progress reset', async ({
  context,
  page,
}) => {
  await addShow(page);
  await page.getByRole('button', { name: 'View Under the Dome', exact: true }).click();
  let detail = page.getByRole('dialog', { name: 'Under the Dome', exact: true });
  await expandDisclosure(detail, 'Adjust count & bookmark');
  await expect(detail.getByLabel('Last episode you finished', { exact: true })).toBeVisible();
  await detail.getByRole('button', { name: 'Mark complete', exact: true }).click();
  await expect(detail.getByRole('combobox', { name: 'Watch status', exact: true })).toHaveValue(
    'completed',
  );
  await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const dialog = await settings(page);
  await settingsCategory(dialog, 'Catalogs & ratings');
  await dialog
    .getByLabel(/TMDB API Read Access Token/)
    .fill('fixture-session-token-not-a-real-credential');
  await dialog.getByRole('button', { name: 'Connect TMDB', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await context.route('https://api.themoviedb.org/**', (route) => {
    const url = new URL(route.request().url());
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,accept,content-type',
      'access-control-allow-methods': 'GET,OPTIONS',
    };
    const result = {
      id: 999,
      name: 'Under the Dome',
      overview: 'A small town is sealed beneath a mysterious dome.',
      first_air_date: '2013-06-24',
      original_language: 'en',
      genre_ids: [18, 9648],
      vote_average: 7.2,
      vote_count: 1000,
      popularity: 90,
    };
    if (url.pathname === '/3/tv/999')
      return route.fulfill({
        headers,
        json: {
          ...result,
          number_of_episodes: 39,
          number_of_seasons: 3,
          external_ids: { imdb_id: 'tt1553656', tvdb_id: 264492 },
        },
      });
    return route.fulfill({
      headers,
      json: { results: url.pathname.endsWith('/tv') ? [result] : [], page: 1, total_pages: 1 },
    });
  });
  await page.locator('.catalog-options > summary').click();
  await page.getByLabel('Catalog source', { exact: true }).selectOption('tmdb');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  // Search metadata has no IMDb identity yet; details must reconcile before any save.
  await page.getByRole('button', { name: 'View Under the Dome', exact: true }).click();
  detail = page.getByRole('dialog', { name: 'Under the Dome', exact: true });
  await expect(detail.getByRole('combobox', { name: 'Watch status', exact: true })).toHaveValue(
    'completed',
  );
  await expect(detail.getByLabel('Episodes finished', { exact: false })).toHaveValue('39');
  await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await navigate(page, 'My library');
  await expect(page.getByTestId('media-card')).toHaveCount(1);
  await expect(titleCard(page).getByText('Completed', { exact: true })).toBeVisible();
});

test('personal sites search, open direct title links, and survive backup restore without changing progress', async ({ context, page }) => {
  let visits = 0;
  await context.route('https://watch.example/**', (route) => {
    visits += 1;
    return route.fulfill({ contentType: 'text/html', body: '<title>Personal watch site</title><p>Fixture site</p>' });
  });
  await addShow(page);
  const preferences = await settings(page);
  await settingsCategory(preferences, 'Watch sites');
  const manager = preferences.getByRole('region', { name: 'Watch sites', exact: true });
  await manager.getByRole('button', { name: 'Add watch site', exact: true }).click();
  await manager.getByLabel('Site name', { exact: true }).fill('Home cinema');
  await manager.getByLabel('Website address', { exact: true }).fill('watch.example');
  await manager.getByLabel(/Search address/).fill('https://watch.example/search?q={title}');
  await manager.getByRole('button', { name: 'Save watch site', exact: true }).click();
  await expect(manager.getByText('Watch site saved.', { exact: true })).toBeVisible();
  await expect(manager.getByRole('button', { name: 'Prefer Home cinema' })).toHaveAttribute('aria-pressed', 'true');
  expect(visits).toBe(0);
  await preferences.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'View Under the Dome', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'Under the Dome', exact: true });
  const panel = detail.getByRole('region', { name: 'Where to watch', exact: true });
  await expect(panel.getByRole('link', { name: 'Search Home cinema' })).toHaveAttribute('href', 'https://watch.example/search?q=Under%20the%20Dome');
  await panel.locator('summary').click();
  await panel.getByLabel('Title link', { exact: true }).fill('https://watch.example/shows/under-the-dome');
  await panel.getByRole('button', { name: 'Save title link', exact: true }).click();
  const open = panel.getByRole('link', { name: 'Open title on Home cinema' });
  await expect(open).toHaveAttribute('href', 'https://watch.example/shows/under-the-dome');
  expect(visits).toBe(0);
  const popupPromise = context.waitForEvent('page');
  await open.click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL('https://watch.example/shows/under-the-dome');
  await popup.close();
  expect(visits).toBe(1);
  await expect(detail.getByRole('combobox', { name: 'Watch status', exact: true })).toHaveValue('planned');
  await expect(detail.getByLabel('Episodes finished', { exact: false })).toHaveValue('0');
  await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const backupDialog = await settings(page);
  const downloadPromise = page.waitForEvent('download');
  await settingsRecovery(backupDialog);
  await backupDialog.getByRole('button', { name: 'Export backup', exact: true }).click();
  const backup = await readDownload(await downloadPromise);
  const parsed = JSON.parse(backup);
  expect(parsed.watchSites.sites).toHaveLength(1);
  expect(parsed.watchSites.links).toHaveLength(1);
  expect(parsed.progress['tvmaze:1'].status).toBe('planned');
  await settingsCategory(backupDialog, 'Watch sites');
  await backupDialog.getByRole('button', { name: 'Remove Home cinema' }).click();
  await backupDialog.getByRole('button', { name: 'Remove site', exact: true }).click();
  await expect(backupDialog.getByRole('button', { name: 'Edit Home cinema' })).toHaveCount(0);
  await settingsRecovery(backupDialog);
  await backupDialog.getByLabel('Import backup file', { exact: true }).setInputFiles({
    name: 'watch-sites.json', mimeType: 'application/json', buffer: Buffer.from(backup),
  });
  await backupDialog.getByRole('button', { name: 'Replace from backup', exact: true }).click();
  await expect(backupDialog.getByText('Your library was restored.', { exact: true })).toBeVisible();
  await backupDialog.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await navigate(page, 'My library');
  await page.getByRole('button', { name: 'View Under the Dome', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open title on Home cinema' })).toHaveAttribute('href', 'https://watch.example/shows/under-the-dome');
  await expect(page.getByRole('combobox', { name: 'Watch status', exact: true })).toHaveValue('planned');
});

test('watch site forms reject executable addresses, support local servers and fit a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 844 });
  const preferences = await settings(page);
  await settingsCategory(preferences, 'Watch sites');
  const manager = preferences.getByRole('region', { name: 'Watch sites', exact: true });
  await manager.getByRole('button', { name: 'Add watch site', exact: true }).click();
  await manager.getByLabel('Site name', { exact: true }).fill('My Jellyfin');
  await manager.getByLabel('Website address', { exact: true }).fill('javascript:alert(1)');
  await manager.getByRole('button', { name: 'Save watch site', exact: true }).click();
  await expect(manager.getByRole('alert')).toContainText('https:// or http://');
  await manager.getByLabel('Website address', { exact: true }).fill('http://localhost:8096');
  await manager.getByRole('button', { name: 'Save watch site', exact: true }).click();
  await expect(manager.getByRole('link', { name: 'Open My Jellyfin' })).toHaveAttribute('href', 'http://localhost:8096/');
  const overflow = await preferences.evaluate((element) => element.scrollWidth > element.clientWidth + 1);
  expect(overflow).toBe(false);
  await preferences.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'View Under the Dome', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'Under the Dome', exact: true });
  await detail.locator('.watch-link-details > summary').click();
  await detail.getByLabel('Title link', { exact: true }).fill('https://unrelated.example/watch');
  await detail.getByRole('button', { name: 'Save title link', exact: true }).click();
  await expect(detail.getByRole('alert')).toContainText('same site');
  await expect(detail.getByRole('link', { name: 'Open My Jellyfin' })).toHaveAttribute('href', 'http://localhost:8096/');
});

test('unsaved progress is protected on Escape and switching to playlists', async ({ page }) => {
  await addShow(page);
  await page.getByRole('button', { name: 'View Under the Dome', exact: true }).click();
  const detail = page.getByRole('dialog', { name: 'Under the Dome', exact: true });
  await expandDisclosure(detail, 'Adjust count & bookmark');
  await detail.getByLabel('Episodes finished', { exact: false }).fill('3');
  await expect(detail.getByRole('combobox', { name: 'Watch status', exact: true })).toHaveValue('watching');
  await page.keyboard.press('Escape');
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Keep editing', exact: true })).toBeFocused();
  await detail.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(detail.getByLabel('Episodes finished', { exact: false })).toHaveValue('3');
  await detail.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect(detail.getByText('Progress saved in every playlist.')).toBeVisible();
  await expandDisclosure(detail, 'Adjust count & bookmark');
  await detail.getByLabel('Episodes finished', { exact: false }).fill('8');
  await detail.getByRole('button', { name: 'Manage playlists', exact: true }).click();
  await expect(detail).toBeVisible();
  await detail.getByRole('button', { name: 'Discard changes', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Add to playlists', exact: true });
  await expect(picker).toBeVisible();
  await picker.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'View Under the Dome', exact: true }).click();
  await expect(page.getByLabel('Episodes finished', { exact: false })).toHaveValue('3');
});


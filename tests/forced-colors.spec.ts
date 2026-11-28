import { expect, test, type Locator, type Page } from '@playwright/test';
import { initialState, reduceLibrary } from '../src/core/model';
import type { Media, WatchStatus } from '../src/core/types';
import { navigate } from './helpers/navigation';

const media: Media = {
  id: 'custom:contrast',
  provider: 'custom',
  providerId: 'contrast',
  kind: 'tv',
  title: 'Contrast title',
  description: '',
  genres: ['Drama'],
  totalEpisodes: 10,
  rating: 8,
};

async function savedLibrary(page: Page) {
  await page.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({
      json:
        url.pathname === '/shows' && !Number(url.searchParams.get('page'))
          ? [{ id: 11, name: 'Catalog contrast title', genres: ['Drama'], rating: { average: 8 } }]
          : [],
    });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Browse catalog', exact: true })).toBeVisible();
  let state = initialState();
  for (const status of [
    'planned',
    'watching',
    'completed',
    'on_hold',
    'dropped',
  ] as WatchStatus[]) {
    const title = { ...media, id: `${media.id}-${status}`, title: `${media.title} ${status}` };
    state = reduceLibrary(state, { type: 'addMedia', media: title });
    state = reduceLibrary(state, {
      type: 'setProgress',
      mediaId: title.id,
      patch: { status, episodesWatched: 4 },
    });
  }
  // Real persisted library data, rendered by MediaCard, not inserted test DOM.
  await page.evaluate(
    (value) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('whats-next-library', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('library', 'readwrite');
          tx.objectStore('library').put(value, 'current');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    state,
  );
  await page.reload();
  await navigate(page, 'My library');
}

async function tabTo(page: Page, target: Locator) {
  for (let count = 0; count < 100; count++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error(`Keyboard could not reach ${await target.getAttribute('class')}`);
}

async function expectRing(target: Locator) {
  await expect(target).toBeVisible();
  const ring = await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      style: style.outlineStyle,
      width: parseFloat(style.outlineWidth),
      color: style.outlineColor,
    };
  });
  expect(ring.style).toBe('solid');
  expect(ring.width).toBeGreaterThanOrEqual(2);
  expect(ring.color).not.toBe('rgba(0, 0, 0, 0)');
}

async function paints(page: Page) {
  const track = page.getByRole('progressbar', {
    name: 'Contrast title watching progress',
    exact: true,
  });
  await expect(track).toBeVisible();
  await expect(track).toHaveAttribute('aria-valuenow', '40');
  await expect(track).toHaveAttribute('aria-valuetext', '4 / 10 episodes');
  return track.evaluate((element) => {
    const fill = element.querySelector('i')!;
    const trackStyle = getComputedStyle(element);
    const fillStyle = getComputedStyle(fill);
    return {
      track: trackStyle.backgroundColor,
      border: trackStyle.borderTopWidth,
      fill: fillStyle.backgroundColor,
      adjust: fillStyle.forcedColorAdjust,
      fraction: fill.getBoundingClientRect().width / element.clientWidth,
      height: fill.getBoundingClientRect().height,
    };
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`forced colors ${colorScheme}: saved badges and real progress stay distinguishable`, async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active', colorScheme });
    await savedLibrary(page);
    expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
    expect(
      await page.evaluate(
        (scheme) => matchMedia(`(prefers-color-scheme: ${scheme})`).matches,
        colorScheme,
      ),
    ).toBe(true);
    const badges = page.locator('.media-grid .status-badge, .media-grid .rating-badge');
    await expect(badges).toHaveCount(10);
    for (const badge of await badges.all()) {
      await expect(badge).toBeVisible();
      const paint = await badge.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          border: style.borderTopWidth,
          borderStyle: style.borderTopStyle,
          borderColor: style.borderTopColor,
          color: style.color,
          background: style.backgroundColor,
        };
      });
      expect(paint.border).toBe('1px');
      expect(paint.borderStyle).toBe('solid');
      expect(paint.color).not.toBe(paint.background);
      expect(paint.borderColor).not.toBe(paint.background);
    }
    const paint = await paints(page);
    expect(paint.border).toBe('1px');
    expect(paint.adjust).toBe('none');
    expect(paint.fill).not.toBe(paint.track);
    expect(paint.fraction).toBeCloseTo(0.4, 2);
    expect(paint.height).toBeGreaterThan(0);
  });

  test(`forced colors ${colorScheme}: keyboard rings survive component overrides`, async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active', colorScheme });
    await savedLibrary(page);
    const search = page.getByRole('searchbox', { name: 'Search saved titles', exact: true });
    await tabTo(page, search);
    await expect(search).toBeFocused();
    await expectRing(search.locator('..'));
    const status = page.getByLabel('Filter watch status', { exact: true });
    await tabTo(page, status);
    await expectRing(status);
    const filters = page.locator('.smart-filters > summary');
    await tabTo(page, filters);
    await expectRing(filters);
    await page.keyboard.press('Enter');
    const kind = page.getByLabel('Title type', { exact: true });
    await tabTo(page, kind);
    await expectRing(kind);
    const drama = page.getByRole('checkbox', { name: 'Drama', exact: true });
    await tabTo(page, drama);
    await expectRing(drama.locator('..'));
    const minimumYear = page.getByLabel('From year', { exact: true });
    await tabTo(page, minimumYear);
    await expectRing(minimumYear);
    const poster = page.getByRole('button', { name: 'View Contrast title watching', exact: true });
    await tabTo(page, poster);
    await expectRing(poster);
    await expectRing(poster.locator('..'));
    const skip = page.locator('.skip-link');
    await tabTo(page, skip);
    await expectRing(skip);
    const settings = page.getByRole('button', { name: 'Settings', exact: true });
    await tabTo(page, settings);
    await expectRing(settings);
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
    await tabTo(page, dialog.getByLabel('Theme', { exact: true }));
    await expectRing(dialog.getByLabel('Theme', { exact: true }));
    const summary = dialog.locator('.milestone-effects > summary');
    await tabTo(page, summary);
    await expectRing(summary);
    await page.keyboard.press('Escape');
    await navigate(page, 'Discover');
    const categories = page.getByRole('button', { name: 'Categories', exact: true });
    await tabTo(page, categories);
    await page.keyboard.press('Enter');
    const catalogDrama = page
      .getByRole('group', { name: 'Catalog categories', exact: true })
      .getByRole('checkbox', { name: 'Drama', exact: true });
    await tabTo(page, catalogDrama);
    await page.keyboard.press('Space');
    const collapse = page.getByRole('button', { name: /^Categories ·/ });
    await tabTo(page, collapse);
    await page.keyboard.press('Enter');
    const chip = page.getByRole('button', { name: 'Remove category Drama', exact: true });
    await tabTo(page, chip);
    await expectRing(chip);
  });
}

test('forced-color overrides leave ordinary library rendering unchanged after toggling', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'none' });
  await savedLibrary(page);
  const before = await paints(page);
  expect(before.adjust).toBe('auto');
  expect(before.border).toBe('0px');
  await page.emulateMedia({ forcedColors: 'active' });
  expect((await paints(page)).adjust).toBe('none');
  await page.emulateMedia({ forcedColors: 'none' });
  expect(await paints(page)).toEqual(before);
});

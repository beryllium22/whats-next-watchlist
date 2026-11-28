import { expect, test, type Page } from '@playwright/test';

const title = 'A title with more to discover';
const shows = [1, 2, 3].map(id => ({ id, name: id === 1 ? title : `Nearby title ${id}`, genres: ['Adventure', 'Fantasy'], runtime: 42, premiered: '2024-01-01', rating: { average: 8.4 }, type: 'Scripted', image: null, summary: '<p>A long synopsis that stays inside the preview. '.repeat(30) + '</p>' }));
async function setup(page: Page) {
  await page.route('https://api.tvmaze.com/**', route => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: url.pathname === '/shows' ? Number(url.searchParams.get('page')) ? [] : shows : { ...shows[0], _embedded: { episodes: [] } } });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: `View ${title}`, exact: true })).toBeVisible();
}
async function inViewport(page: Page) {
  const panel = page.getByRole('region', { name: `Preview of ${title}`, exact: true });
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box).not.toBeNull();
  const size = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(size.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);
  return panel;
}

test('mouse preview adds metadata without requests or moving the title grid', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await setup(page);
  const card = page.getByTestId('media-card').first();
  await card.scrollIntoViewIfNeeded();
  const before = await card.boundingBox();
  const scrollBefore = await page.evaluate(() => scrollY);
  let detailRequests = 0;
  page.on('request', request => { if (/\/shows\/1(?:\?|$)/.test(request.url())) detailRequests++; });
  await card.hover();
  const panel = await inViewport(page);
  await expect(panel).toContainText('42 min / episode');
  await expect(panel).toContainText('Adventure · Fantasy');
  await expect(panel.getByText(/A long synopsis/)).not.toBeVisible();
  await expect(card).toHaveCount(1);
  expect(await card.boundingBox()).toEqual(before);
  expect(await page.evaluate(() => scrollY)).toBe(scrollBefore);
  await panel.getByText('Synopsis', { exact: true }).click();
  await expect(panel.getByText(/A long synopsis/)).toBeVisible();
  await inViewport(page);
  await page.screenshot({ path: info.outputPath('title-hover-preview-desktop.png') });
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  expect(detailRequests).toBe(0);
  expect(errors).toEqual([]);
});

test('keyboard focus opens preview, Arrow Down enters it, and Escape restores Info focus', async ({ page }) => {
  await setup(page);
  const button = page.getByRole('button', { name: `Info preview for ${title}`, exact: true });
  await button.scrollIntoViewIfNeeded();
  await button.focus();
  const panel = await inViewport(page);
  await page.keyboard.press('ArrowDown');
  await expect(panel.getByRole('button', { name: `Close preview of ${title}`, exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panel).toHaveCount(0);
});

test.describe('Windows touchscreen preview', () => {
  test.use({ viewport: { width: 760, height: 844 }, hasTouch: true });
  test('Info tap provides the same metadata, leaves card controls intact and dismisses on scroll', async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setup(page);
    const card = page.getByTestId('media-card').first();
    const button = page.getByRole('button', { name: `Info preview for ${title}`, exact: true });
    await button.scrollIntoViewIfNeeded();
    const before = await card.boundingBox();
    await button.tap();
    const panel = await inViewport(page);
    await expect(panel).toContainText('Adventure · Fantasy');
    expect(await card.boundingBox()).toEqual(before);
    const panelBox = (await panel.boundingBox())!, buttonBox = (await button.boundingBox())!;
    // Desktop has room to place the preview beside the card; either axis
    // may separate it, but the Info control must remain unobscured.
    expect(panelBox.y + panelBox.height <= buttonBox.y || panelBox.y >= buttonBox.y + buttonBox.height ||
      panelBox.x + panelBox.width <= buttonBox.x || panelBox.x >= buttonBox.x + buttonBox.width).toBe(true);
    await page.screenshot({ path: info.outputPath('title-preview-small-desktop.png') });
    // A desktop row can already be at the document bottom. Scroll toward
    // available space and prove movement before asserting scroll dismissal.
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await page.evaluate(y => window.scrollBy(0, y > 0 ? -80 : 80), scrollBefore);
    await expect.poll(() => page.evaluate(() => window.scrollY)).not.toBe(scrollBefore);
    await expect(panel).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(760);
  });
});

 test('opening full details from the preview returns keyboard focus to the original Info button', async ({ page }) => {
  await setup(page);
  const info = page.getByRole('button', { name: `Info preview for ${title}`, exact: true });
  await info.scrollIntoViewIfNeeded();
  await info.focus();
  const panel = await inViewport(page);
  await panel.getByRole('button', { name: 'Open title details', exact: true }).click();
  await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(info).toBeFocused();
});

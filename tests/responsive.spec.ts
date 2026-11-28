import { manualAddButton } from './helpers/manual-add';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { navigate } from './helpers/navigation';
import { settingsCategory } from './helpers/settings';

const show = {
  id: 1,
  name: 'Desktop navigation series',
  genres: ['Drama'],
  premiered: '2020-01-01',
  summary: '<p>A catalog fixture for responsive interaction.</p>',
  rating: { average: 8 },
  image: null,
  externals: {},
  _embedded: { episodes: [] },
};
test.beforeEach(async ({ context, page }) => {
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: url.pathname === '/shows' ? [show] : show });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: `View ${show.name}`, exact: true })).toBeVisible();
});

async function noOverflow(page: Page, root?: Locator) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  if (root)
    expect(await root.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}
async function desktopMeasurements(root: Locator) {
  const violations = await root.evaluate((container) => {
    const visible = (el: HTMLElement) =>
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      el.getBoundingClientRect().width > 0 &&
      el.getBoundingClientRect().height > 0;
    const targets = Array.from(container.querySelectorAll<HTMLElement>('button, a[href], summary'))
      .filter(visible)
      // WCAG's inline-text exception is confined to prose paragraph links. It
      // does not exempt card titles, footers, action rows or navigation links.
      .filter(
        (el) =>
          !(el.tagName === 'A' && el.closest('p') && getComputedStyle(el).display === 'inline'),
      )
      .flatMap((el) => {
        const r = el.getBoundingClientRect();
        return r.width < 24 || r.height < 39.9
          ? [
              {
                name: el.getAttribute('aria-label') || el.textContent?.trim(),
                class: el.className,
                width: r.width,
                height: r.height,
              },
            ]
          : [];
      });
    const fonts = Array.from(container.querySelectorAll<HTMLElement>('*'))
      .filter(visible)
      .filter((el) =>
        Array.from(el.childNodes).some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
        ),
      )
      .flatMap((el) => {
        const size = parseFloat(getComputedStyle(el).fontSize);
        return size < 11 && !(size === 0 && (el.title || el.getAttribute('aria-label')))
          ? [{ text: el.textContent?.trim().slice(0, 80), class: el.className, size }]
          : [];
      });
    return { targets, fonts };
  });
  expect(violations.targets, 'Desktop actions have a real >=24px width and >=40px height').toEqual([]);
  expect(violations.fonts, 'Visible desktop text is at least 11 CSS px').toEqual([]);
}

for (const viewport of [
  { width: 760, height: 600 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
]) {
  test(`desktop controls, forms and navigation at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport);
    const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true });
    await expect(nav.getByRole('button')).toHaveCount(6);
    for (const name of ['Discover', 'Continue watching', 'My library', 'Playlists', 'Watch history', 'Milestones']) {
      const button = nav.getByRole('button', { name, exact: true });
      await expect(button).toBeVisible();
      await expect(button).toHaveAttribute('title', name);
    }
    await expect(page.getByRole('navigation', { name: 'Mobile navigation', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(1);
    await noOverflow(page);
    await desktopMeasurements(page.locator('.app'));
    await page.screenshot({ path: info.outputPath(`discover-${viewport.width}-after.png`) });
    await page
      .getByRole('button', { name: `Add ${show.name} to Watch later`, exact: true })
      .click();
    await navigate(page, 'My library');
    await expect(page.getByTestId('media-card')).toHaveCount(1);
    await desktopMeasurements(page.locator('.app'));
    await page.getByRole('button', { name: `View ${show.name}`, exact: true }).click();
    const detail = page.getByRole('dialog', { name: show.name, exact: true });
    await desktopMeasurements(detail);
    await noOverflow(page, detail);
    await page.screenshot({ path: info.outputPath(`detail-${viewport.width}-after.png`) });
    await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await navigate(page, 'Playlists');
    await page.getByRole('button', { name: 'New playlist', exact: true }).click();
    const playlist = page.getByRole('dialog');
    await playlist.locator('summary').click();
    await desktopMeasurements(playlist);
    await noOverflow(page, playlist);
    await playlist.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await navigate(page, 'Settings');
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
    for (const category of ['Appearance', 'Watch sites', 'Catalogs & ratings', 'Backup', 'About']) {
      await settingsCategory(settings, category);
      await noOverflow(page, settings);
      await desktopMeasurements(settings);
    }
    await settings.getByRole('button', { name: 'Done', exact: true }).click();
    await navigate(page, 'My library');
    await (await manualAddButton(page)).click();
    const custom = page.getByRole('dialog', { name: 'Add custom title', exact: true });
    await noOverflow(page, custom);
    await desktopMeasurements(custom);
    await custom.getByLabel('Title', { exact: true }).fill('Narrow form title');
    await custom.getByRole('button', { name: 'Add to my library', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'View Narrow form title', exact: true }),
    ).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await noOverflow(page);
  });
}

test('desktop Settings remains modal, keyboard accessible and restores focus across resizing', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 600 });
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await settings.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  await page.locator('.skip-link').evaluate((el: HTMLElement) => el.focus());
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement) || !document.hasFocus())).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Done', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(settings).toBeFocused();
  await settings.click();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(settings).toBeFocused();
  await settings.click();
  await page.mouse.click(2, 2);
  await expect(dialog).not.toBeVisible();
  await expect(settings).toBeFocused();
  await noOverflow(page);
});

// Reduced CSS viewports model desktop browser/Electron zoom reflow; these
// are not phone emulation or a separate navigation experience.
for (const viewport of [{ width: 640, height: 450 }, { width: 320, height: 225 }]) {
  test(`desktop navigation survives zoom-equivalent ${viewport.width}px reflow`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true });
    await expect(nav).toBeVisible();
    for (const name of ['Discover', 'Continue watching', 'My library', 'Playlists', 'Watch history', 'Milestones']) {
      const button = nav.getByRole('button', { name, exact: true });
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(button).toHaveAttribute('aria-current', 'page');
    }
    await navigate(page, 'Settings');
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
    await expect(dialog).toBeVisible();
    await noOverflow(page, dialog);
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await navigate(page, 'Discover');
    await noOverflow(page);
    await expect(page.getByRole('navigation', { name: 'Mobile navigation', exact: true })).toHaveCount(0);
  });
}

for (const width of [760, 1440]) {
  test(`simultaneous milestone and toast occupy separate rows at ${width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('button', { name: `View ${show.name}`, exact: true }).click();
    const detail = page.getByRole('dialog', { name: show.name, exact: true });
    await detail
      .getByRole('combobox', { name: 'Watch status', exact: true })
      .selectOption('watching');
    await detail.getByRole('button', { name: 'Save progress', exact: true }).click();
    await expect(
      detail.getByText('Progress saved in every playlist.', { exact: true }),
    ).toBeVisible();
    await detail.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await navigate(page, 'My library');
    await page
      .getByRole('button', { name: `+1 episode, ${show.name}`, exact: true })
      .click();
    const toast = page.locator('.toast');
    const celebration = page.locator('.celebration');
    await expect(toast).toBeVisible();
    await expect(celebration).toBeVisible();
    // Measure the final hit box, not the transient entrance-scale transform.
    await celebration.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    await expect
      .poll(async () => {
        const a = (await toast.boundingBox())!;
        const b = (await celebration.boundingBox())!;
        return a.y + a.height <= b.y || b.y + b.height <= a.y;
      })
      .toBe(true);
    const stack = (await page.locator('.notification-stack').boundingBox())!;
    expect(stack.x).toBeGreaterThanOrEqual(0);
    expect(stack.x + stack.width).toBeLessThanOrEqual(width);
    expect(stack.y + stack.height).toBeLessThanOrEqual(844);
    await desktopMeasurements(page.locator('.notification-stack'));
    await page.screenshot({ path: info.outputPath(`notifications-${width}-after.png`) });
  });
}

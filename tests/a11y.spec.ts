import { expandDisclosure } from './helpers/disclosures';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { navigate } from './helpers/navigation';
import { settingsCategory } from './helpers/settings';

// Bound locator stalls so CI can report their actionability diagnostics.
test.use({ actionTimeout: 7_000 });

function stage(info: TestInfo, name: string) {
  console.log(`[a11y] ${info.title}: ${name}`);
}

const show = {
  id: 41,
  name: 'Accessibility fixture series',
  genres: ['Drama'],
  premiered: '2020-01-01',
  summary: '<p>A deterministic series for accessibility checks.</p>',
  rating: { average: 8 },
  image: null,
  externals: {},
  status: 'Ended',
  _embedded: {
    episodes: [
      { id: 410, name: 'First chapter', season: 1, number: 1, runtime: 30 },
      { id: 411, name: 'Second chapter', season: 1, number: 2, runtime: 30 },
    ],
  },
};

async function scan(page: Page, info: TestInfo, screen: string) {
  stage(info, `scan start: ${screen}`);
  return test.step(
    `axe ${screen}`,
    async () => {
      // Keep all default rules and the whole rendered document. The experimental
      // visible-label rule is opt-in in axe; explicitly enable it rather than
      // limiting the suite to a tag subset that could hide other regressions.
      const results = await new AxeBuilder({ page })
        .options({ rules: { 'label-content-name-mismatch': { enabled: true } } })
        .analyze();
      await info.attach(`axe-${screen}.json`, {
        body: JSON.stringify(results, null, 2),
        contentType: 'application/json',
      });
      const incomplete = results.incomplete
        .filter(({ id }) => id === 'color-contrast')
        .flatMap(({ nodes }) =>
          nodes.map(({ target, html, failureSummary }) => ({ target, html, failureSummary })),
        );
      if (incomplete.length) {
        const evidence = await page.evaluate((entries) => {
          const describe = (element: Element) => {
            const style = getComputedStyle(element);
            return {
              tag: element.tagName,
              id: element.id,
              className: element.getAttribute('class'),
              rect: element.getBoundingClientRect().toJSON(),
              color: style.color,
              backgroundColor: style.backgroundColor,
              backgroundImage: style.backgroundImage,
              opacity: style.opacity,
              fontSize: style.fontSize,
              fontWeight: style.fontWeight,
              overflowX: style.overflowX,
              overflowY: style.overflowY,
              position: style.position,
              clipPath: style.clipPath,
              filter: style.filter,
              visibility: style.visibility,
            };
          };
          return {
            viewport: { width: innerWidth, height: innerHeight },
            scroll: { x: scrollX, y: scrollY },
            nodes: entries.map((entry) => {
              // This app has no shadow DOM/frames. Do not silently guess when an
              // axe target cannot be resolved as one ordinary CSS selector.
              if (entry.target.length !== 1 || typeof entry.target[0] !== 'string')
                return { ...entry, resolution: 'unsupported compound target' };
              let element: Element | null;
              try {
                element = document.querySelector(entry.target[0]);
              } catch {
                return { ...entry, resolution: 'invalid selector' };
              }
              if (!element) return { ...entry, resolution: 'not present after scan' };
              const rect = element.getBoundingClientRect();
              const range = document.createRange();
              range.selectNodeContents(element);
              const textRects = Array.from(range.getClientRects(), (r) => r.toJSON());
              const ancestors = [];
              for (let parent = element.parentElement; parent; parent = parent.parentElement)
                ancestors.push(describe(parent));
              const x = rect.left + rect.width / 2,
                y = rect.top + rect.height / 2;
              const centerInViewport = x >= 0 && x < innerWidth && y >= 0 && y < innerHeight;
              return {
                ...entry,
                resolution: 'resolved',
                element: describe(element),
                textRects,
                ancestors,
                centerInViewport,
                centerHitStack: centerInViewport
                  ? document.elementsFromPoint(x, y).map(describe)
                  : [],
                modalHeader: element
                  .closest('dialog')
                  ?.querySelector('.dialog-header')
                  ?.getBoundingClientRect()
                  .toJSON(),
              };
            }),
          };
        }, incomplete);
        await info.attach(`contrast-incomplete-evidence-${screen}.json`, {
          body: JSON.stringify(evidence, null, 2),
          contentType: 'application/json',
        });
      }
      if (screen.startsWith('settings-'))
        await page.screenshot({
          path: info.outputPath(`${screen}-scan-viewport.png`),
          fullPage: false,
        });
      const blocking = results.violations.filter(
        ({ impact }) => impact === 'serious' || impact === 'critical',
      );
      // Soft assertions collect evidence from every screen even if one fails.
      expect.soft(blocking, `${screen}: serious/critical axe violations`).toEqual([]);
      const lower = results.violations.filter(
        ({ impact }) => impact !== 'serious' && impact !== 'critical',
      );
      if (lower.length) {
        info.annotations.push({
          type: 'axe-lower-severity',
          description: `${screen}: ${lower.map(({ id, impact, nodes }) => `${id} (${impact}, ${nodes.length} nodes)`).join('; ')}`,
        });
      }
      stage(info, `scan complete: ${screen}`);
    },
    { timeout: 15_000 },
  );
}

for (const theme of ['dark', 'light', 'oled'] as const) {
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 760, height: 844 },
  ]) {
    test(`rendered accessibility ${theme} ${viewport.width}px`, async ({ page, context }, info) => {
      test.setTimeout(60_000);
      stage(info, 'fixture and initial catalog');
      await page.setViewportSize(viewport);
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      const unexpectedRequests: string[] = [];
      await context.route('https://**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.hostname !== 'api.tvmaze.com') {
          unexpectedRequests.push(url.origin + url.pathname);
          return route.abort();
        }
        return route.fulfill({ json: url.pathname === '/shows' ? [show] : show });
      });
      await page.goto('/');
      await expect(
        page.getByRole('button', { name: `View ${show.name}`, exact: true }),
      ).toBeVisible();

      stage(info, 'open Settings from footer');
      // Set the real preference through the UI, not by injecting theme CSS.
      await page
          .getByRole('button', { name: 'Settings', exact: true })
        .click();
      const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
      stage(info, 'select theme');
      await settings.getByLabel('Theme', { exact: true }).selectOption(theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      stage(info, 'disable celebration animation');
      await settings.locator('.milestone-effects > summary').click();
      await settings.getByRole('checkbox', { name: /Celebrate milestones/ }).uncheck();
      stage(info, 'theme keyboard focus and screenshot');
      const themeControl = settings.getByLabel('Theme', { exact: true });
      await themeControl.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(themeControl).toBeFocused();
      await themeControl.scrollIntoViewIfNeeded();
      const themeBox = await themeControl.boundingBox();
      expect(themeBox).not.toBeNull();
      expect(themeBox!.y).toBeGreaterThanOrEqual(0);
      expect(themeBox!.y + themeBox!.height).toBeLessThanOrEqual(viewport.height);
      await page.screenshot({ path: info.outputPath('settings-theme-focus.png'), fullPage: false });
      for (const category of [
        'Appearance',
        'Watch sites',
        'Catalogs & ratings',
        'Backup',
        'About',
      ]) {
        stage(info, `settings category: ${category}`);
        await settingsCategory(settings, category);
        await scan(page, info, `settings-${category}`);
      }
      stage(info, 'close Settings and inspect Discover');
      await settings.getByRole('button', { name: 'Done', exact: true }).click();
      await page.evaluate(() => window.scrollTo(0, 0));
      await scan(page, info, 'discover');
      await page.screenshot({ path: info.outputPath('discover.png'), fullPage: false });

      stage(info, 'save fixture to Library');
      await page
        .getByRole('button', { name: `Add ${show.name} to Watch later`, exact: true })
        .click();
      await navigate(page, 'My library');
      await expect(page.getByTestId('media-card')).toHaveCount(1);
      await scan(page, info, 'library');
      await page.screenshot({ path: info.outputPath('library.png'), fullPage: false });
      stage(info, 'open Detail and inspect focus');
      const opener = page.getByRole('button', { name: `View ${show.name}`, exact: true });
      await opener.click();
      const detail = page.getByRole('dialog', { name: show.name, exact: true });
      await expect(detail.getByRole('combobox', { name: 'Last episode you finished', exact: true })).toBeVisible();
      const summary = detail.locator('summary').filter({ hasText: 'About this title' });
      await summary.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(summary).toBeFocused();
      await page.screenshot({ path: info.outputPath('detail-summary-focus.png'), fullPage: false });
      await scan(page, info, 'detail');
      stage(info, 'save Watching progress');
      await detail
        .getByRole('combobox', { name: 'Watch status', exact: true })
        .selectOption('watching');
      await expandDisclosure(detail, 'Adjust count & bookmark');
      await detail.getByLabel('Episodes finished', { exact: true }).fill('1');
      await detail.getByRole('button', { name: 'Save progress', exact: true }).click();
      await expect(
        detail.getByText('Progress saved in every playlist.', { exact: true }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(detail).not.toBeVisible();
      await expect(opener).toBeFocused();
      await expect(
        page.getByRole('button', { name: `+1 episode, ${show.name}`, exact: true }),
      ).toBeVisible();
      await scan(page, info, 'library-watching');
      stage(info, 'navigate Continue');
      await navigate(page, 'Continue watching');
      await expect(page.getByTestId('resume-card')).toHaveCount(1);
      await expect(
        page.getByRole('button', { name: `+1 episode, ${show.name}`, exact: true }),
      ).toBeVisible();
      await scan(page, info, 'continue-watching');
      await page.screenshot({ path: info.outputPath('continue-watching.png'), fullPage: false });

      stage(info, 'keyboard access to secondary desktop destinations');
      const milestones = page.getByRole('navigation', { name: 'Main navigation' })
        .getByRole('button', { name: 'Milestones', exact: true });
      await milestones.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: 'Milestones', exact: true })).toBeVisible();
      await scan(page, info, 'milestones');
      await navigate(page, 'Watch history');
      await scan(page, info, 'watch-history');
      expect(pageErrors).toEqual([]);
      expect(unexpectedRequests, 'No live catalog, ratings, or external-site requests').toEqual([]);
    });
  }
}

// axe cannot resolve a gradient's background. Test the actual browser-resolved
// colors separately; this is not a replacement for the unfiltered axe scans.
for (const width of [1440, 760]) {
  test(`light hero text contrast across every accent at ${width}px`, async ({
    page,
    context,
  }, info) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: width === 760 ? 844 : 1000 });
    await context.route('https://api.tvmaze.com/**', (route) => route.fulfill({ json: [] }));
    await page.goto('/');
    await page.locator('.catalog-getting-started > summary').click();
    await expect(page.locator('.hero')).toBeVisible();
    for (const accent of ['violet', 'mint', 'blue', 'rose', 'amber']) {
      await page
          .getByRole('button', { name: 'Settings', exact: true })
        .click();
      const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
      await settings.getByLabel('Theme', { exact: true }).selectOption('light');
      await settings.getByLabel('Accent color', { exact: true }).selectOption(accent);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(page.locator('html')).toHaveAttribute('data-accent', accent);
      await settings.getByRole('button', { name: 'Done', exact: true }).click();
      const evidence = await page.locator('.hero').evaluate((hero) => {
        const style = getComputedStyle(hero);
        const colors = Array.from(style.backgroundImage.matchAll(/rgba?\(([^)]+)\)/g), (match) =>
          match[1]
            .trim()
            .split(/[,\s/]+/)
            .map(Number),
        );
        return {
          gradient: style.backgroundImage,
          declaredGradient: style.getPropertyValue('--hero').trim(),
          supportsDeclaredGradient: CSS.supports('background-image', style.getPropertyValue('--hero').trim()),
          stops: colors,
          text: ['.hero-copy .eyebrow', '.hero-copy p', '.hero-link'].map((selector) => {
            const element = hero.querySelector(selector)!;
            const computed = getComputedStyle(element);
            const ancestors = [];
            for (let current: Element | null = element; current; current = current.parentElement) {
              const s = getComputedStyle(current);
              ancestors.push({
                opacity: s.opacity,
                filter: s.filter,
                mixBlendMode: s.mixBlendMode,
              });
            }
            const foreground = computed.color.match(/^rgba?\(([^)]+)\)$/);
            return {
              selector,
              color: computed.color,
              rgb: foreground
                ? foreground[1]
                    .trim()
                    .split(/[,\s/]+/)
                    .map(Number)
                : [],
              fontSize: computed.fontSize,
              ancestors,
            };
          }),
        };
      });
      // Explicit sRGB interpolation means each background channel remains
      // between its stop extrema. Taking each channel's minimum independently
      // yields a conservative lower luminance bound, including between stops.
      // We assert all foregrounds are darker, so this is a lower contrast bound.
      // Chromium serializes the default sRGB space without the explicit token.
      // Verify the applied custom property and browser support, while still
      // measuring the resolved background/foreground colors below.
      expect(evidence.declaredGradient).toContain('in srgb');
      expect(evidence.supportsDeclaredGradient).toBe(true);
      expect(evidence.gradient).toMatch(/^linear-gradient\(/);
      expect(evidence.stops).toHaveLength(3);
      for (const stop of evidence.stops) {
        expect(stop.length === 3 || (stop.length === 4 && stop[3] === 1)).toBe(true);
        expect(stop.slice(0, 3).every((channel) => channel >= 0 && channel <= 255)).toBe(true);
      }
      const minimumBackground = [0, 1, 2].map((channel) =>
        Math.min(...evidence.stops.map((stop) => stop[channel])),
      );
      // WCAG 2.2: unrounded ratios; sRGB threshold 0.04045.
      // https://www.w3.org/WAI/WCAG22/Understanding/relative-luminance.html
      // https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
      const luminance = (rgb: number[]) =>
        rgb
          .slice(0, 3)
          .map((channel) => {
            const value = channel / 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          })
          .reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
      const backgroundLuminance = luminance(minimumBackground);
      const ratios = evidence.text.map((text) => {
        expect(text.rgb.length === 3 || (text.rgb.length === 4 && text.rgb[3] === 1)).toBe(true);
        for (const ancestor of text.ancestors) {
          expect(ancestor.opacity).toBe('1');
          expect(ancestor.filter).toBe('none');
          expect(ancestor.mixBlendMode).toBe('normal');
        }
        const foregroundLuminance = luminance(text.rgb);
        expect(foregroundLuminance).toBeLessThan(backgroundLuminance);
        const minimumRatio = (backgroundLuminance + 0.05) / (foregroundLuminance + 0.05);
        expect(
          minimumRatio,
          `${accent} ${text.selector}: unrounded gradient contrast bound`,
        ).toBeGreaterThanOrEqual(4.5);
        return { selector: text.selector, minimumRatio };
      });
      await info.attach(`hero-contrast-${accent}.json`, {
        body: JSON.stringify({ ...evidence, minimumBackground, ratios }, null, 2),
        contentType: 'application/json',
      });
    }
  });
}

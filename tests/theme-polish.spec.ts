import { expect, test } from '@playwright/test';

// Exercise the actual theme tokens and rendered overlay styles without external catalogs.
test('semantic overlays stay opaque and readable across all themes and accents', async ({
  page,
}, info) => {
  await page.route('https://api.tvmaze.com/**', (route) =>
    route.fulfill({
      json: [
        {
          id: 501,
          name: 'Theme fixture',
          genres: [],
          summary: '',
          image: null,
          rating: { average: 8 },
          premiered: '2020-01-01',
          status: 'Ended',
        },
      ],
    }),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.quick-add').first()).toBeVisible();
  const report = [];
  for (const theme of ['dark', 'light', 'oled']) {
    for (const accent of ['violet', 'mint', 'blue', 'rose', 'amber']) {
      await page.evaluate(
        ({ theme, accent }) => {
          document.documentElement.dataset.theme = theme;
          document.documentElement.dataset.accent = accent;
        },
        { theme, accent },
      );
      const pairs = await page.evaluate(() => {
        const probe = document.createElement('span');
        document.body.append(probe);
        const rgb = (token: string) => {
          probe.style.color = `var(${token})`;
          return getComputedStyle(probe)
            .color.match(/[\d.]+/g)!
            .map(Number);
        };
        const luminance = (values: number[]) => {
          const c = values
            .slice(0, 3)
            .map((v) => v / 255)
            .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
          return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
        };
        const result = [
          'ticket-front',
          'ticket-back',
          'rating',
          'quick-add',
          'quick-add-hover',
          'quick-add-saved',
          'status',
          'status-completed',
          'status-on-hold',
          'status-dropped',
        ].map((prefix) => {
          const text = rgb(`--${prefix}-text`),
            background = rgb(`--${prefix}-bg`);
          const a = luminance(text),
            b = luminance(background);
          return {
            prefix,
            contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
            opaque: background.length === 3 || background[3] === 1,
          };
        });
        probe.remove();
        return result;
      });
      const rendered = await page.evaluate(() => {
        const button = getComputedStyle(document.querySelector('.quick-add')!);
        const probe = document.createElement('span');
        document.body.append(probe);
        probe.style.color = 'var(--quick-add-bg)';
        const background = getComputedStyle(probe).color;
        probe.style.color = 'var(--quick-add-text)';
        const color = getComputedStyle(probe).color;
        probe.remove();
        return {
          actualBackground: button.backgroundColor,
          actualColor: button.color,
          background,
          color,
        };
      });
      expect(rendered.actualBackground).toBe(rendered.background);
      expect(rendered.actualColor).toBe(rendered.color);
      for (const pair of pairs) {
        expect(pair.opaque, `${theme}/${accent}/${pair.prefix} opaque`).toBe(true);
        expect(pair.contrast, `${theme}/${accent}/${pair.prefix} contrast`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
      report.push({ theme, accent, pairs });
    }
    await page.screenshot({
      path: info.outputPath(`semantic-overlays-${theme}.png`),
      fullPage: false,
    });
  }
  await info.attach('theme-overlay-contrast.json', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });
});

import { expect, test } from '@playwright/test';

type RenderProbeWindow = Window & {
  cardRatingFormats: { firstBatch: number; nextBatch: number };
};

test('revealing a cached batch does not repeat existing card rating-render work', async ({
  context,
  page,
}) => {
  // This is a narrow render-work proxy, not a React profiler or a timing benchmark.
  // The production preview build formats each card rating once during rendering.
  // Distinct fixture ratings distinguish retained cards from newly mounted cards.
  // No dialog or hover preview is opened, so only card badges format these values.
  await context.addInitScript(() => {
    const probe = window as unknown as RenderProbeWindow;
    probe.cardRatingFormats = { firstBatch: 0, nextBatch: 0 };
    const original = Number.prototype.toFixed;
    Number.prototype.toFixed = function (digits?: number) {
      if (digits === 1) {
        const value = this.valueOf();
        if (value === 8.1) probe.cardRatingFormats.firstBatch++;
        if (value === 8.2) probe.cardRatingFormats.nextBatch++;
      }
      return original.call(this, digits);
    };
  });
  let indexRequests = 0;
  await context.route('https://api.tvmaze.com/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/shows' || Number(url.searchParams.get('page')) !== 0)
      return route.fulfill({ status: 404 });
    indexRequests++;
    return route.fulfill({
      json: Array.from({ length: 48 }, (_, index) => ({
        id: index + 1,
        name: `Render fixture ${String(index + 1).padStart(2, '0')}`,
        genres: [],
        rating: { average: index < 24 ? 8.1 : 8.2 },
        image: null,
      })),
    });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.mouse.move(0, 0);
  await page.goto('/');
  await expect(page.getByTestId('media-card')).toHaveCount(24);
  await expect(page.getByTestId('media-card').first()).toHaveAttribute('data-media-id', 'tvmaze:1');
  await expect(page.getByTestId('media-card').last()).toHaveAttribute('data-media-id', 'tvmaze:24');
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as RenderProbeWindow).cardRatingFormats.firstBatch),
    )
    .toBeGreaterThanOrEqual(24);
  // Let initial passive effects and layout finish before measuring the reveal.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            (window as unknown as RenderProbeWindow).cardRatingFormats = {
              firstBatch: 0,
              nextBatch: 0,
            };
            resolve();
          }),
        );
      }),
  );
  await page.getByTestId('catalog-sentinel').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('media-card')).toHaveCount(48);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  expect(
    await page.evaluate(() => (window as unknown as RenderProbeWindow).cardRatingFormats),
  ).toEqual({
    firstBatch: 0,
    nextBatch: 24,
  });
  expect(indexRequests).toBe(1);
});

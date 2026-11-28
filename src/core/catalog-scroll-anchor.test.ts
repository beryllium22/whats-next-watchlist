import { afterEach, describe, expect, it, vi } from 'vitest';
import { visibleCatalogCard } from './catalog-scroll-anchor';

function card(bottom: number) {
  return { getBoundingClientRect: vi.fn(() => ({ bottom })) } as unknown as HTMLElement;
}
function fixture({ top = -30_000, bottom = 600, left = 100, width = 800 } = {}) {
  const cards = Array.from({ length: 1000 }, (_, i) => card(i < 990 ? -100 : 100));
  const hit = vi.fn<(x: number, y: number) => Element | null>();
  vi.stubGlobal('window', { innerWidth: 1440, innerHeight: 1000 });
  vi.stubGlobal('document', { elementFromPoint: hit });
  const grid = {
    getBoundingClientRect: vi.fn(() => ({ top, bottom, left, width })),
    contains: (node: HTMLElement) => cards.includes(node),
  } as unknown as HTMLElement;
  return { cards, hit, grid };
}
function childOf(element: HTMLElement) {
  return { closest: vi.fn(() => element) } as unknown as Element;
}
afterEach(() => vi.unstubAllGlobals());

describe('catalog scroll anchor lookup', () => {
  it('finds a nested poster hit without measuring a thousand earlier cards', () => {
    const { cards, hit, grid } = fixture();
    hit.mockReturnValue(childOf(cards[990]));
    expect(visibleCatalogCard(grid, cards)).toBe(cards[990]);
    expect(hit).toHaveBeenCalledExactlyOnceWith(124, 4);
    expect(grid.getBoundingClientRect).toHaveBeenCalledTimes(1);
    expect(
      cards.every((item) => vi.mocked(item.getBoundingClientRect).mock.calls.length === 0),
    ).toBe(true);
  });

  it('skips gaps and hits outside this grid before choosing a poster', () => {
    const { cards, hit, grid } = fixture({ top: 100 });
    hit
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(childOf(card(100)))
      .mockReturnValue(childOf(cards[0]));
    expect(visibleCatalogCard(grid, cards)).toBe(cards[0]);
    expect(hit.mock.calls).toEqual([
      [124, 104],
      [124, 152],
      [124, 200],
    ]);
  });

  it('uses the original geometric fallback when an overlay covers the grid', () => {
    const { cards, hit, grid } = fixture();
    hit.mockReturnValue(childOf(card(100)));
    expect(visibleCatalogCard(grid, cards)).toBe(cards[990]);
    expect(hit.mock.calls.length).toBeLessThanOrEqual(Math.ceil(1000 / 48));
    expect(cards[989].getBoundingClientRect).toHaveBeenCalledTimes(1);
    expect(cards[990].getBoundingClientRect).toHaveBeenCalledTimes(1);
    expect(cards[991].getBoundingClientRect).not.toHaveBeenCalled();
  });

  it.each([
    { top: 1100, bottom: 1200, width: 800 },
    { top: -200, bottom: 0, width: 800 },
    { top: 100, bottom: 200, width: 0 },
  ])('retains fallback behavior for offscreen or unmeasurable grids: %j', (bounds) => {
    const { cards, hit, grid } = fixture(bounds);
    expect(visibleCatalogCard(grid, cards)).toBe(cards[990]);
    expect(hit).not.toHaveBeenCalled();
  });

  it('clamps hit testing inside a narrow viewport', () => {
    const { cards, hit, grid } = fixture({ top: 0, bottom: 100, left: 50, width: 4 });
    vi.stubGlobal('window', { innerWidth: 10, innerHeight: 60 });
    hit.mockReturnValue(childOf(cards[0]));
    expect(visibleCatalogCard(grid, cards)).toBe(cards[0]);
    expect(hit).toHaveBeenCalledExactlyOnceWith(9, 4);
  });

  it('returns no anchor when no rendered card remains below the viewport top', () => {
    const { hit, grid } = fixture();
    hit.mockReturnValue(null);
    expect(visibleCatalogCard(grid, [card(-10), card(0)])).toBeUndefined();
    expect(visibleCatalogCard(grid, [])).toBeUndefined();
  });
});

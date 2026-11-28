import { describe, expect, it } from 'vitest';
import { appendCatalog, nextVisibleCount } from './catalog-browsing';
import type { Media } from './types';
const title = (id: number): Media => ({
  id: `tvmaze:${id}`,
  providerId: String(id),
  provider: 'tvmaze',
  kind: 'tv',
  title: `Title ${id}`,
  description: '',
  genres: [],
});

describe('continuous catalog browsing', () => {
  it('appends unique IDs without mutating current cards or duplicating pages', () => {
    const current = [title(1), title(2)];
    expect(appendCatalog(current, [title(2), title(3)]).map((m) => m.id)).toEqual([
      'tvmaze:1',
      'tvmaze:2',
      'tvmaze:3',
    ]);
    expect(current).toHaveLength(2);
  });
  it('keeps browsing past 1,000 unique titles and updates matching records', () => {
    const current = Array.from({ length: 1000 }, (_, i) => title(i));
    const result = appendCatalog(current, [title(2000), { ...title(0), title: 'Updated' }]);
    expect(result).toHaveLength(1001);
    expect(result[0].title).toBe('Updated');
    expect(result.at(-1)?.id).toBe('tvmaze:2000');
  });
  it('keeps oversized pages while revealing cards in incremental batches', () => {
    expect(
      appendCatalog(
        [],
        Array.from({ length: 1005 }, (_, i) => title(i)),
      ),
    ).toHaveLength(1005);
    expect(nextVisibleCount(24, 250)).toBe(48);
    expect(nextVisibleCount(48, 50)).toBe(50);
    expect(nextVisibleCount(984, 1200)).toBe(1008);
    expect(nextVisibleCount(24, 0)).toBe(0);
  });
});

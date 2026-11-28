import { describe, expect, it } from 'vitest';
import { compareCatalog, rememberCatalogRank, validCatalogDate } from './catalog-order';
import { appendCatalog } from './catalog-browsing';
import { catalogGenres, matchesCatalogGenre } from './catalog-genres';
import type { Media } from './types';
const media = (id: string, title = id): Media => ({ id, provider: 'tvmaze', providerId: id, kind: 'tv', title, description: '', genres: [], year: 2026 });

describe('catalog ordering and genre filtering', () => {
  it('retains full dates when separately loaded pages are merged and deduplicated', () => {
    const january = rememberCatalogRank(media('1'), '2026-01-01');
    const december = rememberCatalogRank(media('2'), '2026-12-01');
    const result = appendCatalog([january], [december, january]);
    expect(result.sort((a, b) => compareCatalog(a, b, 'newest')).map((m) => m.id)).toEqual(['2', '1']);
    expect(Object.keys(december)).not.toContain('releaseDate');
  });
  it('sorts numeric titles consistently with deterministic ties', () => {
    const items = [media('10', 'Story 10'), media('2', 'Story 2'), media('1', 'Story 2')];
    expect(items.sort((a, b) => compareCatalog(a, b, 'title')).map((m) => m.id)).toEqual(['1', '2', '10']);
  });
  it('rejects impossible dates and safely orders undated results by known year', () => {
    expect(validCatalogDate('2026-02-30')).toBeUndefined();
    expect(validCatalogDate('2024-02-29')).toBe('2024-02-29');
    expect(validCatalogDate('9999-01-01')).toBeUndefined();
    expect(validCatalogDate('2026-13-01')).toBeUndefined();
    const items = [rememberCatalogRank(media('unknown'), '2026-02-30'), rememberCatalogRank(media('dated'), '2026-01-01'), {...media('old'), year: 2025}];
    expect(items.sort((a, b) => compareCatalog(a, b, 'newest')).map((m) => m.id)).toEqual(['dated', 'unknown', 'old']);
  });
  it('offers provider-known genres before matching pages and preserves observed tags', () => {
    expect(catalogGenres('tvmaze', [])).toContain('Science-Fiction');
    expect(catalogGenres('tmdb', [])).toContain('Documentary');
    expect(catalogGenres('tvmaze', [{...media('1'), genres: ['New genre']}])).toContain('New genre');
    expect(matchesCatalogGenre({...media('1'), genres: ['Science-Fiction']}, 'Science Fiction')).toBe(true);
    expect(matchesCatalogGenre({...media('1'), genres: ['Drama']}, 'Crime')).toBe(false);
    expect(matchesCatalogGenre(media('1'), '')).toBe(true);
  });
});

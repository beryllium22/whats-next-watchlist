import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compareCatalog } from '../core/catalog-order';
import { clearCatalogCache, searchCatalog, type CatalogOptions } from './index';

const base: CatalogOptions = { source: 'tmdb', kind: 'all', query: '', sort: 'trending', page: 0, token: 'session-test-token' };
const tv = (id: number, extra: Record<string, unknown> = {}) => ({ id, media_type: 'tv', name: `Series ${id}`, genre_ids: [18], popularity: 0, vote_average: 8, vote_count: 200, ...extra });
const respond = (results: unknown[]) => new Response(JSON.stringify({ results, total_pages: 500 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
beforeEach(() => { clearCatalogCache(); vi.stubGlobal('fetch', vi.fn()); });
afterEach(() => vi.unstubAllGlobals());

describe('source-backed weekly trending', () => {
  it('uses actual weekly mixed feed, excludes people/adult/duplicates and preserves provider rank rather than popularity', async () => {
    vi.mocked(fetch).mockResolvedValue(respond([
      tv(2, { name: 'Zulu', popularity: 1 }),
      { id: 9, media_type: 'person', name: 'A person' },
      { id: 5, media_type: 'movie', title: 'Alpha', popularity: 999 },
      tv(3, { adult: true }), tv(2), { id: 6, media_type: 'podcast', name: 'Unknown type' },
    ]));
    const result = await searchCatalog(base);
    expect(result.items.map(item => item.id)).toEqual(['tmdb:tv:2', 'tmdb:movie:5']);
    expect([...result.items].sort((a, b) => compareCatalog(a, b, 'trending')).map(item => item.title)).toEqual(['Zulu', 'Alpha']);
    const url = new URL(String(vi.mocked(fetch).mock.calls[0][0]));
    expect(url.pathname).toBe('/3/trending/all/week');
    expect([...url.searchParams.entries()]).toEqual([['language', 'en-US']]);
    expect(url.href).not.toContain(base.token);
    expect(result.nextPage).toBeNull();
    expect(result.notice).toContain('returned feed');
    expect(result.notice).not.toContain('watched');
  });
  it('filters a title query inside the returned ranked feed without claiming provider-wide search', async () => {
    vi.mocked(fetch).mockResolvedValue(respond([tv(1, { name: 'ISTANBUL Nights' }), tv(2)]));
    const result = await searchCatalog({ ...base, query: 'istanbul' });
    expect(result.items.map(item => item.title)).toEqual(['ISTANBUL Nights']);
    expect(result.notice).toContain('not the whole catalog');
    expect(String(vi.mocked(fetch).mock.calls[0][0])).not.toContain('query=');
  });
  it('uses the dedicated movie endpoint even when response media_type is absent', async () => {
    vi.mocked(fetch).mockResolvedValue(respond([{ id: 4, title: 'Movie', genre_ids: [14] }]));
    const result = await searchCatalog({ ...base, kind: 'movie' });
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('/trending/movie/week?');
    expect(result.items[0].kind).toBe('movie');
  });
  it('uses TV trending for anime and only retains the existing Japanese-animation subset', async () => {
    vi.mocked(fetch).mockResolvedValue(respond([
      tv(1, { media_type: undefined, genre_ids: [16], original_language: 'ja' }),
      tv(2, { genre_ids: [16], original_language: 'en' }),
      tv(3, { genre_ids: [18], original_language: 'ja' }),
    ]));
    const result = await searchCatalog({ ...base, kind: 'anime' });
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('/trending/tv/week?');
    expect(result.items.map(item => item.id)).toEqual(['tmdb:tv:1']);
    expect(result.notice).toContain('not all anime');
  });
  it('does not invent feed pagination or a TVmaze trending capability and still requires a session token', async () => {
    expect((await searchCatalog({ ...base, page: 1 })).nextPage).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    await expect(searchCatalog({ ...base, source: 'tvmaze' })).rejects.toThrow('TMDB only');
    await expect(searchCatalog({ ...base, token: '' })).rejects.toThrow('Token');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects malformed provider responses rather than reporting an empty successful feed', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ results: {} }), { status: 200 }));
    await expect(searchCatalog(base)).rejects.toThrow('unexpected trending response');
  });
});

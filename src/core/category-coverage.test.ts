import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogGenres, categoryLabel, matchesCatalogGenre } from './catalog-genres';
import { validateMedia, validateBackup } from './backup';
import { initialState, reduceLibrary } from './model';
import { createListsFile, parseListsFile, mergeListsFile } from './lists-file';
import { defaultSmartCriteria, matchesSmartFilter, pickerGenres, pickCandidates, validateSmartCriteria } from './organization';
import { clearCatalogCache, searchCatalog } from '../catalog';
import type { Media } from './types';
const media: Media = { id: 'tvmaze:1', provider: 'tvmaze', providerId: '1', title: 'Nature story', description: '', genres: ['Science-Fiction'], kind: 'tv', showType: 'Documentary' };
afterEach(() => { vi.unstubAllGlobals(); clearCatalogCache(); });
describe('provider category coverage', () => {
  it('offers every known TVmaze genre and separate show types before results arrive', () => {
    const categories = catalogGenres('tvmaze', []);
    expect(categories.filter((v) => !v.startsWith('type:'))).toHaveLength(28);
    expect(categories.filter((v) => v.startsWith('type:'))).toHaveLength(11);
    expect(categories).toContain('type:Documentary');
    expect(categories).toContain('type:Animation');
    expect(categories).toContain('Anime');
    expect(categoryLabel('type:Documentary')).toBe('Documentary · show type');
    for (const category of categories) {
      const fixture = category.startsWith('type:')
        ? { ...media, genres: [], showType: category.slice(5) }
        : { ...media, genres: [category], showType: undefined };
      expect(matchesCatalogGenre(fixture, category), category).toBe(true);
    }
  });
  it('scopes TMDB known categories to movies or TV, with union only for all titles', () => {
    const movies = catalogGenres('tmdb', [], '', 'movie');
    const tv = catalogGenres('tmdb', [], '', 'tv');
    expect(movies).toHaveLength(19); expect(tv).toHaveLength(16);
    expect(movies).toContain('Science Fiction'); expect(movies).not.toContain('Soap');
    expect(tv).toContain('Sci-Fi & Fantasy'); expect(tv).not.toContain('TV Movie');
    expect(catalogGenres('tmdb', [], '', 'anime')).toEqual(tv);
    expect(new Set(catalogGenres('tmdb', []))).toEqual(new Set([...movies, ...tv]));
  });
  it('preserves unknown provider strings and selected legacy values without inventing metadata', () => {
    expect(catalogGenres('tvmaze', [{ ...media, showType: 'Future format', genres: ['New genre'] }], 'Legacy genre')).toEqual(expect.arrayContaining(['type:Future format', 'New genre', 'Legacy genre']));
    const unknown = { ...media, showType: undefined, genres: [] };
    expect(matchesCatalogGenre(unknown, '')).toBe(true);
    expect(matchesCatalogGenre(unknown, 'type:Documentary')).toBe(false);
    expect(matchesCatalogGenre({ ...media, genres: ['Documentary'], showType: undefined }, 'type:Documentary')).toBe(false);
    expect(matchesCatalogGenre({ ...media, genres: [] }, 'Documentary')).toBe(false);
  });
  it('shares spelling aliases but never conflates provider composite genres or animation with anime', () => {
    for (const alias of ['Science Fiction', 'Science-Fiction', 'Sci-Fi']) expect(matchesCatalogGenre(media, alias)).toBe(true);
    expect(matchesCatalogGenre(media, 'Sci-Fi & Fantasy')).toBe(false);
    expect(matchesCatalogGenre({ ...media, genres: ['Action & Adventure'] }, 'Action')).toBe(false);
    expect(matchesCatalogGenre({ ...media, genres: [], showType: 'Animation' }, 'Anime')).toBe(false);
  });
  it('combines title, kind, and typed category in saved-library and picker filters', () => {
    const state = initialState();
    const criteria = { ...defaultSmartCriteria(), query: 'nature', kind: 'tv' as const, genre: 'type:Documentary' };
    expect(matchesSmartFilter(media, state, criteria)).toBe(true);
    expect(matchesSmartFilter(media, state, { ...defaultSmartCriteria(), query: 'documentary' })).toBe(true);
    expect(matchesSmartFilter(media, state, { ...criteria, kind: 'anime' })).toBe(false);
    expect(matchesSmartFilter(media, state, { ...criteria, query: 'other' })).toBe(false);
    expect(matchesSmartFilter(media, state, { ...criteria, genre: 'Science Fiction' })).toBe(true);
    expect(pickerGenres([media], 'all')).toContain('type:Documentary');
    expect(pickCandidates([media], state, { kind: 'tv', genre: 'Science Fiction', maxMinutes: null, includeOnHold: false })).toEqual([media]);
    expect(validateSmartCriteria({ ...criteria, genre: `type:${'x'.repeat(100)}` }).genre).toHaveLength(105);
  });
  it('keeps show type through save, backup validation, and list export/import without requiring legacy metadata', async () => {
    const saved = reduceLibrary(initialState(), { type: 'addMedia', media, playlistId: 'watch-later' });
    expect(saved.media[media.id].showType).toBe('Documentary');
    expect(validateBackup(saved).media[media.id].showType).toBe('Documentary');
    const imported = mergeListsFile(initialState(), await parseListsFile(createListsFile(saved))).state;
    expect(imported.media[media.id].showType).toBe('Documentary');
    expect(validateMedia({ ...media, showType: undefined }).showType).toBeUndefined();
    for (const showType of [null, 17, {}, '', 'x'.repeat(101)]) expect(() => validateMedia({ ...media, showType })).toThrow();
  });
  it('retains actual TVmaze type and explicitly tagged anime without guessing from language/animation', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify([
      { id: 1, name: 'Documentary', genres: [], type: 'Documentary' },
      { id: 2, name: 'Animation', genres: [], type: 'Animation', language: 'Japanese' },
      { id: 3, name: 'Anime', genres: ['Anime'], type: 'Animation' },
      { id: 4, name: 'Unknown', genres: [], type: null },
    ]), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const page = await searchCatalog({ source: 'tvmaze', kind: 'all', query: '', sort: 'popular', page: 0 });
    expect(page.items.map((item) => [item.showType, item.kind])).toEqual([
      ['Documentary', 'tv'], ['Animation', 'tv'], ['Animation', 'anime'], [undefined, 'tv'],
    ]);
  });
});

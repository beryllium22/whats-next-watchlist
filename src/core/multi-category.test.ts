import { describe, expect, it } from 'vitest';
import { catalogGenres, matchesCategories, selectedCategories } from './catalog-genres';
import { defaultSmartCriteria, matchesSmartFilter, pickCandidates, reduceOrganization, validateSmartCriteria } from './organization';
import { initialState } from './model';
import { validateBackup } from './backup';
import type { Media } from './types';

const title: Media = { id: 'tvmaze:1', provider: 'tvmaze', providerId: '1', kind: 'tv', title: 'An adventure', description: '', genres: ['Adventure', 'Fantasy', 'Magic'], showType: 'Animation', runtimeMinutes: 24 };
const other: Media = { ...title, id: 'tvmaze:2', providerId: '2', genres: ['Adventure'], showType: 'Documentary' };

describe('multi-category matching and persisted filters', () => {
  it('combines two or three actual genre tags using explicit any/all', () => {
    expect(matchesCategories(title, ['Magic', 'Adventure', 'Fantasy'], 'all')).toBe(true);
    expect(matchesCategories(other, ['Magic', 'Adventure', 'Fantasy'], 'any')).toBe(true);
    expect(matchesCategories(other, ['Magic', 'Adventure', 'Fantasy'], 'all')).toBe(false);
    expect(matchesCategories({ ...title, genres: ['Fantasy'] }, ['Magic'], 'any')).toBe(false);
    expect(matchesCategories({ ...title, genres: [] }, [], 'all')).toBe(true);
    expect(matchesCategories({ ...title, genres: [] }, ['Fantasy'], 'any')).toBe(false);
  });
  it('ANDs metadata dimensions while applying any/all within each dimension', () => {
    const categories = ['Adventure', 'Fantasy', 'type:Animation', 'type:Documentary'];
    expect(matchesCategories(title, categories, 'any')).toBe(true);
    expect(matchesCategories(other, categories, 'any')).toBe(true);
    expect(matchesCategories({ ...title, genres: ['Comedy'] }, categories, 'any')).toBe(false);
    expect(matchesCategories({ ...title, showType: 'Scripted' }, categories, 'any')).toBe(false);
    expect(matchesCategories(title, ['Adventure', 'Fantasy', 'type:Animation'], 'all')).toBe(true);
    expect(matchesCategories(title, categories, 'all')).toBe(false);
    expect(matchesCategories({ ...title, showType: undefined }, ['Adventure', 'type:Animation'], 'any')).toBe(false);
    expect(matchesCategories({ ...title, genres: ['Animation'], showType: undefined }, ['type:Animation'])).toBe(false);
  });
  it('shares aliases but preserves composite genres and unknown provider values', () => {
    const sciFi = { ...title, genres: ['Science-Fiction', 'Magic'], showType: 'Future format' };
    expect(matchesCategories(sciFi, ['Sci-Fi', 'Magic', 'type:Future format'], 'all')).toBe(true);
    expect(matchesCategories(sciFi, ['Sci-Fi & Fantasy'], 'any')).toBe(false);
    expect(selectedCategories({ categories: [' Science Fiction ', 'Science-Fiction', 'Sci-Fi', 'type:Animation'] })).toEqual(['Science Fiction', 'type:Animation']);
    expect(catalogGenres('tmdb', [], ['Magic', 'type:Future format'], 'movie')).toEqual(expect.arrayContaining(['Magic', 'type:Future format']));
    expect(catalogGenres('tvmaze', [])).not.toContain('Magic');
    expect(catalogGenres('tvmaze', [title])).toContain('Magic');
  });
  it('preserves scalar legacy meaning and treats explicit empty multiselect as cleared', () => {
    const legacy = { ...defaultSmartCriteria(), genre: 'Fantasy' };
    expect(validateSmartCriteria(legacy)).toEqual(legacy);
    expect(selectedCategories(legacy)).toEqual(['Fantasy']);
    expect(selectedCategories({ ...legacy, categories: [] })).toEqual([]);
    expect(matchesSmartFilter(other, initialState(), legacy)).toBe(false);
    expect(matchesSmartFilter(other, initialState(), { ...legacy, categories: [] })).toBe(true);
  });
  it('uses the same category semantics in library and picker alongside other filters', () => {
    const state = initialState();
    const criteria = { ...defaultSmartCriteria(), categories: ['Magic', 'Adventure', 'Fantasy'], categoryMatch: 'all' as const, query: 'adventure', kind: 'tv' as const };
    expect(matchesSmartFilter(title, state, criteria)).toBe(true);
    expect(matchesSmartFilter(other, state, criteria)).toBe(false);
    expect(matchesSmartFilter(title, state, { ...criteria, kind: 'movie' })).toBe(false);
    const prefs = { kind: 'tv' as const, genre: '', categories: criteria.categories, categoryMatch: 'all' as const, maxMinutes: null, includeOnHold: false };
    expect(pickCandidates([title, other], state, prefs)).toEqual([title]);
    expect(pickCandidates([title, other], state, { ...prefs, categoryMatch: 'any' })).toEqual([title, other]);
    expect(pickCandidates([title], state, { ...prefs, maxMinutes: 10 })).toEqual([]);
  });
  it('round-trips both legacy and multi-category saved filters without schema changes', () => {
    let state = initialState();
    const legacy = { id: 'filter:old', name: 'Legacy fantasy', criteria: { ...defaultSmartCriteria(), genre: 'Fantasy' } };
    const multi = { id: 'filter:new', name: 'Magic adventures', criteria: { ...defaultSmartCriteria(), categories: ['Magic', 'Adventure', 'Fantasy'], categoryMatch: 'all' as const } };
    state = reduceOrganization(state, { type: 'saveFilter', filter: legacy });
    state = reduceOrganization(state, { type: 'saveFilter', filter: multi });
    const restored = validateBackup(JSON.parse(JSON.stringify(state)));
    expect(restored.version).toBe(state.version);
    expect(restored.savedFilters).toEqual([legacy, multi]);
    expect(matchesSmartFilter(title, restored, restored.savedFilters![1].criteria)).toBe(true);
    expect(selectedCategories(restored.savedFilters![0].criteria)).toEqual(['Fantasy']);
  });
  it('accepts more than ten categories while rejecting malformed untrusted input', () => {
    const base = defaultSmartCriteria();
    const categories = Array.from({ length: 40 }, (_, i) => `Provider category ${i}`);
    const valid = validateSmartCriteria({ ...base, categories, categoryMatch: 'any' });
    expect(valid.categories).toEqual(categories);
    expect(valid.categories).not.toBe(categories);
    for (const invalid of [null, 'Fantasy', {}, [null], [[]], [1], [''], ['  '], ['type:'], ['type:  '], ['x'.repeat(101)], Array(2), Array(1001).fill('Fantasy')]) {
      expect(() => validateSmartCriteria({ ...base, categories: invalid })).toThrow();
    }
    for (const invalid of [null, 'or', '', 1]) expect(() => validateSmartCriteria({ ...base, categories: [], categoryMatch: invalid })).toThrow();
    expect(validateSmartCriteria({ ...base, categories: [`type:${'x'.repeat(100)}`] }).categories![0]).toHaveLength(105);
    expect(() => validateSmartCriteria({ ...base, categories: [], unsupported: true })).toThrow();
  });
});

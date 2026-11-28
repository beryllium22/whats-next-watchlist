import { describe, expect, it } from 'vitest';
import { initialState, reduceLibrary } from './model';
import { pickCandidates, pickerGenres } from './organization';
import type { Media } from './types';
const title = (id: string, patch: Partial<Media> = {}): Media => ({
  id: `tvmaze:${id}`,
  provider: 'tvmaze',
  providerId: id,
  kind: 'tv',
  title: `Show ${id}`,
  genres: ['Drama'],
  description: '',
  ...patch,
});
const prefs = { kind: 'all' as const, genre: '', maxMinutes: null, includeOnHold: false };
describe('picker source and recovery data', () => {
  it('includes every genre in the supplied source, deduplicates casing, and limits only by explicit type', () => {
    const source = [
      title('1', { genres: ['Drama', ' drama ', ''] }),
      title('2', { kind: 'anime', genres: ['Fantasy', 'Animation'] }),
      title('3', { kind: 'movie', genres: ['Crime'] }),
    ];
    expect(pickerGenres(source, 'all')).toEqual(['Animation', 'Crime', 'Drama', 'Fantasy']);
    expect(pickerGenres(source, 'movie')).toEqual(['Crime']);
    expect(pickerGenres(source, 'custom')).toEqual([]);
  });
  it('uses verified provider identity to exclude a saved completed title from catalog picks', () => {
    const saved = title('1', { externalIds: { imdb: 'tt1234567' } });
    let state = reduceLibrary(initialState(), {
      type: 'addMedia',
      media: saved,
      playlistId: 'watch-later',
    });
    state = reduceLibrary(state, {
      type: 'setProgress',
      mediaId: saved.id,
      patch: { status: 'completed' },
    });
    const otherProvider = title('99', {
      id: 'tmdb:tv:99',
      provider: 'tmdb',
      externalIds: { imdb: 'tt1234567' },
    });
    expect(pickCandidates([otherProvider, title('2')], state, prefs).map((m) => m.id)).toEqual([
      'tvmaze:2',
    ]);
  });
  it('deduplicates resolved identities and avoids their repeat without removing a sole match', () => {
    const saved = title('1', { externalIds: { imdb: 'tt1234567' } });
    const state = reduceLibrary(initialState(), {
      type: 'addMedia',
      media: saved,
      playlistId: 'watch-later',
    });
    const alias = title('99', {
      id: 'tmdb:tv:99',
      provider: 'tmdb',
      externalIds: { imdb: 'tt1234567' },
    });
    expect(pickCandidates([alias, saved, title('2')], state, prefs)).toHaveLength(2);
    expect(
      pickCandidates([alias, saved, title('2')], state, prefs, saved.id).map((m) => m.id),
    ).toEqual(['tvmaze:2']);
    expect(pickCandidates([alias, saved], state, prefs, saved.id)).toHaveLength(1);
  });
  it('does not let an ineligible sparse alias hide a later eligible representation', () => {
    const saved = title('1', {
      runtimeMinutes: 25,
      genres: ['Drama'],
      externalIds: { imdb: 'tt1234567' },
    });
    let state = reduceLibrary(initialState(), {
      type: 'addMedia',
      media: saved,
      playlistId: 'watch-later',
    });
    const alias = title('99', {
      id: 'tmdb:tv:99',
      provider: 'tmdb',
      runtimeMinutes: undefined,
      genres: [],
      externalIds: { imdb: 'tt1234567' },
    });
    const options = { ...prefs, genre: 'Drama', maxMinutes: 30 };
    expect(pickCandidates([alias, saved], state, options).map((m) => m.id)).toEqual([saved.id]);
    expect(pickCandidates([saved, alias], state, options).map((m) => m.id)).toEqual([saved.id]);
    state = reduceLibrary(state, {
      type: 'setProgress',
      mediaId: saved.id,
      patch: { status: 'completed' },
    });
    expect(pickCandidates([alias, saved], state, options)).toEqual([]);
  });
});

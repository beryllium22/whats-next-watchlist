import { describe, expect, it } from 'vitest';
import { initialState, reduceLibrary, getProgress } from './model';
import { progressPresentation } from './progress-presentation';
import { messageOf } from './errors';
import type { Media } from './types';
const now = '2026-10-31T00:00:00.000Z';
const media: Media = { id: 'custom:test', provider: 'custom', providerId: 'test', kind: 'tv', title: 'Test', description: '', genres: [], totalEpisodes: 12 };
describe('progress presentation without data mutation', () => {
  it('shows completed zero-count records as finished, preserving all recorded data', () => {
    const progress = { ...getProgress(initialState(), media.id), status: 'completed' as const };
    const before = structuredClone(progress);
    expect(progressPresentation(media, progress)).toEqual({ percent: 100, label: 'Finished' });
    expect(progress).toEqual(before);
  });
  it('shows paused movie minutes with a known runtime and hides unknown-runtime bars', () => {
    const progress = { ...getProgress(initialState(), media.id), status: 'watching' as const, positionMinutes: 45 };
    expect(progressPresentation({ ...media, kind: 'movie', runtimeMinutes: 90 }, progress)).toEqual({ percent: 50, label: 'Paused at 45 min' });
    expect(progressPresentation({ ...media, kind: 'movie' }, progress)).toEqual({ percent: null, label: 'Paused at 45 min' });
    expect(progressPresentation({ ...media, kind: 'movie', runtimeMinutes: 30 }, progress).percent).toBe(100);
  });
});
describe('safe thrown-value messages', () => {
  it.each([null, undefined, 0, '', {}, { message: 'not an Error' }, new Error('   ')])('uses the fallback for %s', (error) => {
    expect(messageOf(error, 'Try again.')).toBe('Try again.');
  });
  it('preserves real error messages', () => expect(messageOf(new Error('Storage full'))).toBe('Storage full'));
});
describe('playlist name uniqueness', () => {
  const create = () => reduceLibrary(initialState(), { type: 'createPlaylist', id: 'one', name: 'Weekend' }, now);
  it('rejects case-insensitive trimmed duplicates on create and rename', () => {
    const state = create();
    expect(() => reduceLibrary(state, { type: 'createPlaylist', name: ' weekend ' }, now)).toThrow(/already/i);
    expect(() => reduceLibrary(state, { type: 'updatePlaylist', id: 'watch-later', name: ' WEEKEND ', description: '', color: '#ffffff' }, now)).toThrow(/already/i);
  });
  it('allows metadata edits to legacy duplicate names and allows a unique rename', () => {
    const state = create();
    state.playlists[0].name = 'weekend';
    const edited = reduceLibrary(state, { type: 'updatePlaylist', id: 'one', name: 'Weekend', description: 'Preserved legacy data', color: '#ffffff' }, now);
    expect(edited.playlists.find((p) => p.id === 'one')?.description).toBe('Preserved legacy data');
    expect(reduceLibrary(edited, { type: 'updatePlaylist', id: 'one', name: 'Another', description: '', color: '#ffffff' }, now).playlists.find((p) => p.id === 'one')?.name).toBe('Another');
  });
});

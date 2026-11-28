import { describe, expect, it } from 'vitest';
import {
  getAchievementMetrics,
  getProgress,
  getStats,
  initialState,
  reduceLibrary,
  resolveMediaId,
} from './model';
import { validateBackup } from './backup';
import type { LibraryAction, LibraryState, Media } from './types';

const now = '2026-10-30T19:00:00.000Z';
const show: Media = {
  id: 'tvmaze:10',
  provider: 'tvmaze',
  providerId: '10',
  kind: 'tv',
  title: 'A story',
  description: 'A shared story.',
  genres: ['Drama'],
  totalEpisodes: 12,
  externalIds: { imdb: 'tt1234567' },
};
const apply = (state: LibraryState, action: LibraryAction) => reduceLibrary(state, action, now);
const seeded = () =>
  apply(initialState(), { type: 'addMedia', media: show, playlistId: 'watch-later' });

describe('global watch records', () => {
  it('shares one progress record across two playlists and preserves it after playlist deletion', () => {
    let state = seeded();
    state = apply(state, { type: 'createPlaylist', id: 'weekend', name: 'Weekend' });
    state = apply(state, { type: 'addToPlaylist', playlistId: 'weekend', mediaId: show.id });
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { status: 'completed' } });
    expect(
      state.playlists.every((p) => getProgress(state, p.mediaIds[0]).status === 'completed'),
    ).toBe(true);
    expect(getStats(state)).toEqual({ total: 1, completed: 1, watching: 0, episodes: 12 });
    const events = state.history.length;
    state = apply(state, { type: 'deletePlaylist', id: 'watch-later' });
    state = apply(state, { type: 'removeFromPlaylist', playlistId: 'weekend', mediaId: show.id });
    expect(getProgress(state, show.id).status).toBe('completed');
    expect(state.history).toHaveLength(events);
  });

  it('joins verified IMDb identities without mixing provider ratings or matching titles alone', () => {
    let state = seeded();
    const tmdb: Media = {
      ...show,
      id: 'tmdb:tv:90',
      provider: 'tmdb',
      providerId: '90',
      rating: 9.8,
    };
    state = apply(state, { type: 'addMedia', media: tmdb, playlistId: 'watch-later' });
    expect(resolveMediaId(state, tmdb)).toBe(show.id);
    expect(Object.keys(state.media)).toHaveLength(1);
    expect(state.media[show.id].rating).toBeUndefined();
    expect(state.playlists[0].mediaIds).toEqual([show.id]);
    state = apply(state, { type: 'setProgress', mediaId: tmdb.id, patch: { episodesWatched: 2 } });
    expect(getProgress(state, show.id).episodesWatched).toBe(2);
    state = apply(state, {
      type: 'addMedia',
      media: { ...show, id: 'tvmaze:11', providerId: '11', externalIds: undefined },
    });
    expect(Object.keys(state.media)).toHaveLength(2);
    state = apply(state, {
      type: 'addMedia',
      media: { ...tmdb, id: 'tmdb:movie:90', kind: 'movie' },
    });
    expect(Object.keys(state.media)).toHaveLength(3);
  });

  it('updates metadata without linking saved records when details first reveal a matching IMDb identity', () => {
    let state = seeded();
    const tmdb: Media = {
      ...show,
      id: 'tmdb:tv:90',
      provider: 'tmdb',
      providerId: '90',
      externalIds: undefined,
    };
    state = apply(state, { type: 'addMedia', media: tmdb, playlistId: 'watch-later' });
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { episodesWatched: 2, notes: 'A'.repeat(15_000) } });
    state = apply(state, { type: 'setProgress', mediaId: tmdb.id, patch: { episodesWatched: 7, notes: 'B'.repeat(15_000) } });
    const before = state;
    const enriched = { ...tmdb, externalIds: show.externalIds, rating: 8 };
    state = apply(state, { type: 'refreshMedia', media: enriched });
    expect(state.media[tmdb.id]).toMatchObject({ externalIds: show.externalIds, rating: 8 });
    expect(state.media[show.id]).toBe(before.media[show.id]);
    expect(state.progress).toBe(before.progress);
    expect(state.playlists).toBe(before.playlists);
    expect(state.history).toBe(before.history);
    expect(state.aliases).toBe(before.aliases);
    expect(resolveMediaId(state, tmdb.id)).toBe(tmdb.id);
    expect(apply(state, { type: 'refreshMedia', media: enriched })).toBe(state);
    expect(apply(state, { type: 'refreshMedia', media: show })).toBe(state);
    expect(validateBackup(state)).toEqual(state);
  });

  it('never invents an episode total or completion from a manual count', () => {
    let state = apply(initialState(), {
      type: 'addMedia',
      media: { ...show, totalEpisodes: undefined },
    });
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { episodesWatched: 50 } });
    expect(getProgress(state, show.id).status).toBe('watching');
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { status: 'completed' } });
    expect(getProgress(state, show.id).episodesWatched).toBe(50);
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { episodesWatched: 4 } });
    expect(getProgress(state, show.id).status).toBe('watching');
    expect(getProgress(state, show.id).completedAt).toBeNull();
  });

  it('milestones are awarded once and repeated corrections do not multiply episode credit', () => {
    let state = seeded();
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { episodesWatched: 50 } });
    const awardTime = state.achievements['fifty-episodes'];
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { episodesWatched: 0 } });
    state = reduceLibrary(
      state,
      {
        type: 'setProgress',
        mediaId: show.id,
        patch: { episodesWatched: 50, status: 'completed' },
      },
      '2026-10-31T19:00:00.000Z',
    );
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { status: 'watching' } });
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { status: 'completed' } });
    expect(getAchievementMetrics(state)).toMatchObject({ titles: 1, episodes: 50 });
    expect(state.achievements['fifty-episodes']).toBe(awardTime);
    expect(state.achievements['hundred-episodes']).toBeUndefined();
    const unchanged = apply(state, {
      type: 'setProgress',
      mediaId: show.id,
      patch: { status: 'completed' },
    });
    expect(unchanged).toBe(state);
  });

  it('merges explicit duplicate records without losing history or playlist membership', () => {
    let state = seeded();
    const duplicate: Media = {
      ...show,
      id: 'custom:duplicate',
      provider: 'custom',
      providerId: 'duplicate',
      externalIds: undefined,
    };
    state = apply(state, { type: 'addMedia', media: duplicate, playlistId: 'watch-later' });
    state = apply(state, {
      type: 'setProgress',
      mediaId: duplicate.id,
      patch: { episodesWatched: 7, notes: 'My note' },
    });
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { episodesWatched: 2 } });
    const historyCount = state.history.length;
    state = apply(state, { type: 'mergeMedia', keepId: show.id, removeId: duplicate.id });
    expect(Object.keys(state.media)).toHaveLength(1);
    expect(state.playlists[0].mediaIds).toEqual([show.id]);
    expect(getProgress(state, duplicate.id)).toMatchObject({
      episodesWatched: 7,
      notes: 'My note',
    });
    expect(state.history).toHaveLength(historyCount + 1);
    expect(state.history.every((event) => event.mediaId === show.id)).toBe(true);
    expect(() => validateBackup(state)).not.toThrow();
  });

  it('rejects a link that would cut off notes, but allows an exact fit including the separator', () => {
    const duplicate: Media = { ...show, id: 'custom:second', provider: 'custom', providerId: 'second', externalIds: undefined };
    const action = { type: 'mergeMedia', keepId: show.id, removeId: duplicate.id } as const;
    let state = apply(seeded(), { type: 'addMedia', media: duplicate, playlistId: 'watch-later' });
    const firstNotes = 'A'.repeat(10_000);
    const secondNotes = 'B'.repeat(9_999);
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { notes: firstNotes } });
    state = apply(state, { type: 'setProgress', mediaId: duplicate.id, patch: { notes: secondNotes } });
    const before = JSON.stringify(state);
    expect(() => apply(state, action)).toThrow(/combined notes exceed 20,000 characters/);
    expect(JSON.stringify(state)).toBe(before);
    state = apply(state, { type: 'setProgress', mediaId: duplicate.id, patch: { notes: secondNotes.slice(1) } });
    const merged = apply(state, action);
    expect(merged.progress[show.id].notes).toBe(firstNotes + '\n\n' + secondNotes.slice(1));
    expect(resolveMediaId(merged, duplicate.id)).toBe(show.id);
    expect(validateBackup(merged)).toEqual(merged);
  });

  it('deduplicates identical max-length notes before testing whether a link fits', () => {
    const duplicate: Media = { ...show, id: 'custom:second', provider: 'custom', providerId: 'second', externalIds: undefined };
    const notes = 'A'.repeat(20_000);
    let state = apply(seeded(), { type: 'addMedia', media: duplicate });
    for (const mediaId of [show.id, duplicate.id]) state = apply(state, { type: 'setProgress', mediaId, patch: { notes } });
    const merged = apply(state, { type: 'mergeMedia', keepId: show.id, removeId: duplicate.id });
    expect(merged.progress[show.id].notes).toBe(notes);
  });

  it('rejects invalid numeric progress without changing the original state', () => {
    const state = seeded();
    for (const invalid of [NaN, Infinity, -1, 1.5]) {
      expect(() =>
        apply(state, {
          type: 'setProgress',
          mediaId: show.id,
          patch: { episodesWatched: invalid },
        }),
      ).toThrow();
    }
    expect(getProgress(state, show.id).episodesWatched).toBe(0);
  });

  it('reorders only within the selected playlist and never duplicates a membership', () => {
    let state = seeded();
    const other: Media = { ...show, id: 'tvmaze:15', providerId: '15', externalIds: undefined };
    state = apply(state, { type: 'addMedia', media: other, playlistId: 'watch-later' });
    state = apply(state, { type: 'addToPlaylist', mediaId: other.id, playlistId: 'watch-later' });
    state = apply(state, {
      type: 'moveInPlaylist',
      mediaId: other.id,
      playlistId: 'watch-later',
      direction: -1,
    });
    expect(state.playlists[0].mediaIds).toEqual([other.id, show.id]);
  });
});

describe('completed entry edits after catalog growth', () => {
  const completed = () => {
    let state = seeded();
    state = apply(state, { type: 'setProgress', mediaId: show.id, patch: { status: 'completed', season: 1, episode: 12 } });
    return apply(state, { type: 'refreshMedia', media: { ...show, totalEpisodes: 24 } });
  };
  it('preserves completed counts and bookmarks when a full draft only edits notes or rating', () => {
    const state = completed();
    const before = getProgress(state, show.id);
    const next = apply(state, { type: 'setProgress', mediaId: show.id, patch: { ...before, notes: 'A new note', userRating: 8 } });
    expect(next.progress[show.id]).toEqual({ ...before, notes: 'A new note', userRating: 8 });
    expect(next.history.slice(0, state.history.length)).toEqual(state.history);
    expect(next.history.at(-1)?.type).toBe('progress');
    expect(apply(state, { type: 'setProgress', mediaId: show.id, patch: before })).toBe(state);
  });
  it('preserves an explicitly lower count with completed status but supports an explicit completion patch', () => {
    const state = completed();
    const next = apply(state, { type: 'setProgress', mediaId: show.id, patch: { ...state.progress[show.id], episodesWatched: 10 } });
    expect(next.progress[show.id]).toMatchObject({ status: 'completed', episodesWatched: 10, season: 1, episode: 12 });
    const caughtUp = apply(next, { type: 'setProgress', mediaId: show.id, patch: { status: 'completed', episodesWatched: 24, season: 2, episode: 12 } });
    expect(caughtUp.progress[show.id]).toMatchObject({ status: 'completed', episodesWatched: 24, season: 2, episode: 12 });
    expect(caughtUp.progress[show.id].completedAt).toBe(state.progress[show.id].completedAt);
  });
  it('still fills the known total for an explicit transition into completed', () => {
    const state = apply(seeded(), { type: 'setProgress', mediaId: show.id, patch: { status: 'watching', episodesWatched: 3 } });
    expect(apply(state, { type: 'setProgress', mediaId: show.id, patch: { status: 'completed' } }).progress[show.id].episodesWatched).toBe(12);
  });
});

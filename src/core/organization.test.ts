import { describe, expect, it } from 'vitest';
import { initialState, reduceLibrary } from './model';
import {
  defaultSmartCriteria,
  matchesSmartFilter,
  pickCandidates,
  reduceOrganization,
  undoOrganization,
  validateSavedFilters,
  validateSmartCriteria,
} from './organization';
import type { Media } from './types';
const media = (id: string, patch: Partial<Media> = {}): Media => ({
  id: `custom:${id}`,
  provider: 'custom',
  providerId: id,
  kind: 'movie',
  title: `Title ${id}`,
  description: '',
  genres: ['Drama'],
  runtimeMinutes: 90,
  year: 2020,
  ...patch,
});
function seed() {
  let s = initialState();
  for (const m of [
    media('one'),
    media('two', { kind: 'anime', runtimeMinutes: 24 }),
    media('three', { runtimeMinutes: undefined }),
  ])
    s = reduceLibrary(s, { type: 'addMedia', media: m, playlistId: 'watch-later' });
  return s;
}
describe('smart filters and picker', () => {
  it('keeps unknown metadata explicit rather than treating it as zero', () => {
    const s = seed();
    const c = { ...defaultSmartCriteria(), maxRuntimeMinutes: 100, minUserRating: 0 };
    expect(matchesSmartFilter(s.media['custom:one'], s, c)).toBe(false);
    s.progress['custom:one'].userRating = 0;
    expect(matchesSmartFilter(s.media['custom:one'], s, c)).toBe(true);
    expect(matchesSmartFilter(s.media['custom:three'], s, { ...c, minUserRating: null })).toBe(
      false,
    );
    expect(matchesSmartFilter(s.media['custom:three'], s, defaultSmartCriteria())).toBe(true);
  });
  it('filters type, case-insensitive genre, year, query and personal rating', () => {
    const s = seed();
    s.progress['custom:two'].userRating = 9;
    expect(
      Object.values(s.media)
        .filter((m) =>
          matchesSmartFilter(m, s, {
            ...defaultSmartCriteria(),
            kind: 'anime',
            genre: 'drama',
            query: 'TITLE',
            minYear: 2019,
            maxYear: 2021,
            minUserRating: 8,
          }),
        )
        .map((m) => m.id),
    ).toEqual(['custom:two']);
  });
  it('excludes completed/dropped/on-hold by default and avoids repeats only when alternatives exist', () => {
    let s = seed();
    s = reduceLibrary(s, {
      type: 'setProgress',
      mediaId: 'custom:two',
      patch: { status: 'on_hold' },
    });
    const prefs = { kind: 'all' as const, genre: '', maxMinutes: null, includeOnHold: false };
    expect(pickCandidates(Object.values(s.media), s, prefs, 'custom:one').map((m) => m.id)).toEqual(
      ['custom:three'],
    );
    expect(
      pickCandidates(Object.values(s.media), s, { ...prefs, maxMinutes: 100 }, 'custom:one').map(
        (m) => m.id,
      ),
    ).toEqual(['custom:one']);
    expect(
      pickCandidates(Object.values(s.media), s, {
        ...prefs,
        includeOnHold: true,
        maxMinutes: 30,
      }).map((m) => m.id),
    ).toEqual(['custom:two']);
    s = reduceLibrary(s, {
      type: 'setProgress',
      mediaId: 'custom:two',
      patch: { status: 'completed' },
    });
    expect(
      pickCandidates(Object.values(s.media), s, { ...prefs, includeOnHold: true, maxMinutes: 30 }),
    ).toEqual([]);
  });
  it('validates saved criteria, duplicates, limits and poisoned fields', () => {
    const f = { id: 'filter:1', name: 'Movie night', criteria: defaultSmartCriteria() };
    expect(validateSavedFilters([f])[0]).toEqual(f);
    expect(() =>
      validateSavedFilters([f, { ...f, id: 'filter:2', name: ' movie NIGHT ' }]),
    ).toThrow();
    expect(() => validateSmartCriteria({ ...f.criteria, minYear: 2025, maxYear: 2020 })).toThrow();
    expect(() => validateSmartCriteria({ ...f.criteria, maxRuntimeMinutes: NaN })).toThrow();
    expect(() => validateSavedFilters([{ ...f, id: '__proto__' }])).toThrow();
    expect(() => validateSmartCriteria({ ...f.criteria, unexpected: true })).toThrow();
  });
  it('saves, renames and deletes a filter without mutating watch records', () => {
    const before = seed();
    let next = reduceOrganization(before, {
      type: 'saveFilter',
      filter: { id: 'filter:1', name: 'First', criteria: defaultSmartCriteria() },
    });
    next = reduceOrganization(next, {
      type: 'saveFilter',
      filter: {
        id: 'filter:1',
        name: 'Renamed',
        criteria: { ...defaultSmartCriteria(), kind: 'anime' },
      },
    });
    expect(next.savedFilters).toHaveLength(1);
    expect(next.savedFilters?.[0].name).toBe('Renamed');
    expect(next.progress).toBe(before.progress);
    expect(next.history).toBe(before.history);
    expect(reduceOrganization(next, { type: 'deleteFilter', id: 'filter:1' }).savedFilters).toEqual(
      [],
    );
  });
});
describe('atomic organization actions', () => {
  it('bulk removal changes only chosen playlist membership and exact undo restores it', () => {
    const before = seed();
    const next = reduceOrganization(before, {
      type: 'bulkRemove',
      mediaIds: ['custom:one', 'custom:two'],
      playlistId: 'watch-later',
      expectedRevision: before.revision,
    });
    expect(next.playlists[0].mediaIds).toEqual(['custom:three']);
    expect(next.progress).toBe(before.progress);
    expect(next.history).toBe(before.history);
    expect(next.media).toBe(before.media);
    expect(next.revision).toBe(before.revision + 1);
    const restored = undoOrganization(next, {
      before,
      expectedRevision: next.revision,
      label: 'Removed',
    });
    expect(restored.playlists).toEqual(before.playlists);
    expect(restored.revision).toBe(next.revision + 1);
  });
  it('bulk status is one revision and preserves notes, bookmarks and history', () => {
    let before = seed();
    before = reduceLibrary(before, {
      type: 'setProgress',
      mediaId: 'custom:one',
      patch: { notes: 'Remember', season: 2, episode: 3, episodesWatched: 7 },
    });
    const next = reduceOrganization(before, {
      type: 'bulkStatus',
      mediaIds: ['custom:one', 'custom:two'],
      status: 'on_hold',
      expectedRevision: before.revision,
    });
    expect(next.revision).toBe(before.revision + 1);
    expect(next.progress['custom:one']).toMatchObject({
      notes: 'Remember',
      season: 2,
      episode: 3,
      episodesWatched: 7,
      status: 'on_hold',
    });
    expect(next.history.slice(0, before.history.length)).toEqual(before.history);
    expect(next.history.length).toBe(before.history.length + 2);
  });
  it('rejects stale preview and stale Undo including unrelated changes', () => {
    const before = seed();
    const action = {
      type: 'bulkStatus' as const,
      mediaIds: ['custom:one'],
      status: 'on_hold' as const,
      expectedRevision: before.revision,
    };
    const next = reduceOrganization(before, action);
    expect(() => reduceOrganization(next, action)).toThrow(/changed/);
    const changed = reduceLibrary(next, { type: 'createPlaylist', name: 'Other' });
    expect(() =>
      undoOrganization(changed, { before, expectedRevision: next.revision, label: 'Changed' }),
    ).toThrow(/changed/);
  });
  it('invalid or removed selection cannot partially apply', () => {
    const before = seed();
    expect(() =>
      reduceOrganization(before, {
        type: 'bulkStatus',
        mediaIds: ['custom:one', 'custom:missing'],
        status: 'completed',
        expectedRevision: before.revision,
      }),
    ).toThrow();
    expect(before.progress['custom:one'].status).toBe('planned');
    expect(() =>
      reduceOrganization(before, {
        type: 'bulkRemove',
        mediaIds: ['custom:one'],
        playlistId: 'missing',
        expectedRevision: before.revision,
      }),
    ).toThrow();
  });
});

describe('saved view backup compatibility', () => {
  it('round-trips filters through JSON and record archives', async () => {
    const { validateBackup } = await import('./backup');
    const { archiveLines, parseBackupFile, serializeBackup } = await import('./backup-file');
    const state = reduceOrganization(seed(), {
      type: 'saveFilter',
      filter: {
        id: 'filter:night',
        name: 'Evening',
        criteria: { ...defaultSmartCriteria(), maxRuntimeMinutes: 120, minUserRating: 7 },
      },
    });
    expect(validateBackup(JSON.parse(serializeBackup(state))).savedFilters).toEqual(
      state.savedFilters,
    );
    const file = new File([...archiveLines(state)], 'test.wnbackup');
    expect((await parseBackupFile(file)).savedFilters).toEqual(state.savedFilters);
  });
});

it('bulk status Undo keeps completion history and earned milestones, adding corrections', () => {
  const before = seed();
  const changed = reduceOrganization(before, { type: 'bulkStatus', mediaIds: ['custom:one', 'custom:two'], status: 'completed', expectedRevision: before.revision });
  expect(changed.achievements['first-finish']).toBeTruthy();
  const restored = undoOrganization(changed, { before, expectedRevision: changed.revision, label: 'Completed titles' }, '2026-11-01T21:00:00.000Z');
  expect(restored.progress['custom:one'].status).toBe('planned');
  expect(restored.history.slice(0, changed.history.length)).toEqual(changed.history);
  expect(restored.history.slice(-2).map(event => event.type)).toEqual(['progress', 'progress']);
  expect(restored.achievements).toEqual(changed.achievements);
});

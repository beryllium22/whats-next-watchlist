import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createLibraryStore } from './store';
import { initialState, reduceLibrary, getAchievementMetrics } from './model';
import { parseBackup, validateBackup } from './backup';
import { nextRevision, progressVersion, saveTitleProgress, ProgressConflictError } from './progress-edit';
import { addSelection } from './workflows';
import type { LibraryAction, LibraryState, Media, WatchProgress } from './types';

const time = '2026-01-01T00:00:00.000Z';
const later = '2026-01-02T00:00:00.000Z';
const media = (id = 'one', kind: Media['kind'] = 'custom'): Media => ({
  id: `custom:${id}`, provider: 'custom', providerId: id, kind, title: `Title ${id}`, description: '', genres: [],
});
const stores: ReturnType<typeof createLibraryStore>[] = [];
function store(factory = new IDBFactory(), dbName = crypto.randomUUID()) {
  const result = createLibraryStore({ indexedDB: factory, dbName, broadcast: false });
  stores.push(result); return result;
}
afterEach(() => { vi.restoreAllMocks(); stores.splice(0).forEach((entry) => entry.dispose()); });
function added(item = media()) { return reduceLibrary(initialState(), { type: 'addMedia', media: item }, time); }
function change(state: LibraryState, patch: Partial<WatchProgress>, id = media().id, at = later) {
  return reduceLibrary(state, { type: 'setProgress', mediaId: id, patch }, at);
}
async function seed(factory: IDBFactory, dbName: string, state: LibraryState) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('library');
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('library', 'readwrite'); tx.objectStore('library').put(state, 'current');
      tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

describe('manual progress concurrency and atomicity', () => {
  it('creates a new title, its initial membership and progress in one revision', async () => {
    const db = store(); await db.load(); const before = db.getSnapshot().state;
    const saved = await db.saveProgress(media(), { status: 'watching', episodesWatched: 3, notes: 'Keep this' }, progressVersion(before, media()).token);
    const state = db.getSnapshot().state;
    expect(state.revision).toBe(before.revision + 1);
    expect(state.history).toHaveLength(2);
    expect(state.playlists[0].mediaIds).toEqual([media().id]);
    expect(saved.progress).toMatchObject({ episodesWatched: 3, notes: 'Keep this' });
    expect(saved.token).toBe(progressVersion(state, media()).token);
    expect(parseBackup(db.exportBackup())).toEqual(state);
  });
  it('invalid first-time progress leaves no title, membership or journal entry', async () => {
    const db = store(); await db.load(); const before = db.exportBackup();
    await expect(db.saveProgress(media(), { episodesWatched: -1 }, progressVersion(db.getSnapshot().state, media()).token)).rejects.toThrow();
    expect(db.exportBackup()).toBe(before);
  });
  it('rechecks the edited title inside the transaction even with no broadcasts', async () => {
    const factory = new IDBFactory(); const name = crypto.randomUUID();
    const a = store(factory, name); const b = store(factory, name);
    await a.load(); await a.dispatch({ type: 'addMedia', media: media() }); await b.load();
    const old = progressVersion(a.getSnapshot().state, media());
    await b.dispatch({ type: 'setProgress', mediaId: media().id, patch: { notes: 'Newer window', episodesWatched: 9 } });
    await expect(a.saveProgress(media(), { notes: 'Stale draft' }, old.token)).rejects.toBeInstanceOf(ProgressConflictError);
    expect(a.getSnapshot().state.progress[media().id].notes).toBe('Newer window');
    expect(a.getSnapshot().error).toBeNull();
    const reviewed = progressVersion(a.getSnapshot().state, media());
    await a.saveProgress(media(), { notes: 'Explicitly reviewed' }, reviewed.token);
    await b.refresh(); expect(b.getSnapshot().state.progress[media().id].notes).toBe('Explicitly reviewed');
  });
  it('detects edit-and-revert even when every timestamp is identical', () => {
    const first = added(); const token = progressVersion(first, media()).token;
    const changed = change(first, { notes: 'Temporary' }, media().id, time);
    const reverted = change(changed, { notes: '' }, media().id, time);
    expect(reverted.progress[media().id]).toEqual(first.progress[media().id]);
    expect(progressVersion(reverted, media()).token).not.toBe(token);
    expect(() => saveTitleProgress(reverted, media(), { notes: 'Stale' }, token)).toThrow(ProgressConflictError);
  });
  it('does not conflict on unrelated preferences or metadata refreshes', async () => {
    const db = store(); await db.load(); await db.dispatch({ type: 'addMedia', media: media() });
    const old = progressVersion(db.getSnapshot().state, media());
    await db.dispatch({ type: 'updateSettings', patch: { theme: 'light' } });
    await db.dispatch({ type: 'refreshMedia', media: { ...media(), description: 'New catalog description' } });
    await db.saveProgress(media(), { notes: 'My notes' }, old.token);
    expect(db.getSnapshot().state.media[media().id].description).toBe('New catalog description');
    expect(db.getSnapshot().state.settings.theme).toBe('light');
  });
  it('rejects a stale save after a backup removes the title', async () => {
    const db = store(); await db.load(); await db.dispatch({ type: 'addMedia', media: media() });
    const old = progressVersion(db.getSnapshot().state, media());
    await db.importBackup(JSON.stringify(initialState())); const restored = db.exportBackup();
    await expect(db.saveProgress(media(), { notes: 'Should not resurrect' }, old.token)).rejects.toThrow(ProgressConflictError);
    expect(db.exportBackup()).toBe(restored);
  });
  it('a no-change save creates neither another journal event nor another revision', async () => {
    const db = store(); await db.load(); await db.dispatch({ type: 'addMedia', media: media() });
    const before = db.exportBackup(); const version = progressVersion(db.getSnapshot().state, media());
    await db.saveProgress(media(), version.progress, version.token);
    expect(db.exportBackup()).toBe(before);
  });
  it('returns persisted completion dates and supports a second edit without reopening', async () => {
    const db = store(); await db.load();
    let saved = await db.saveProgress(media(), { status: 'completed' }, progressVersion(db.getSnapshot().state, media()).token);
    expect(saved.progress.completedAt).not.toBeNull();
    saved = await db.saveProgress(media(), { notes: 'After finishing' }, saved.token);
    expect(saved.progress.status).toBe('completed');
    expect(saved.progress.notes).toBe('After finishing');
    expect(db.getSnapshot().undo).not.toBeNull();
  });
  it('does not recreate the deleted default playlist on a first save', async () => {
    const db = store(); await db.load(); await db.dispatch({ type: 'deletePlaylist', id: 'watch-later' });
    await db.saveProgress(media(), { notes: 'No default list' }, progressVersion(db.getSnapshot().state, media()).token);
    expect(db.getSnapshot().state.playlists).toHaveLength(0);
    expect(Object.keys(db.getSnapshot().state.media)).toEqual([media().id]);
  });
});

describe('durability failures and numeric boundaries', () => {
  it('quota failure rolls back the whole save and a retry succeeds', async () => {
    const db = store(); await db.load(); const before = db.exportBackup();
    const token = progressVersion(db.getSnapshot().state, media()).token;
    const failure = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('Injected quota failure', 'QuotaExceededError'); });
    await expect(db.saveProgress(media(), { notes: 'Retry me' }, token)).rejects.toThrow(/storage is full/);
    expect(db.exportBackup()).toBe(before);
    failure.mockRestore();
    await db.saveProgress(media(), { notes: 'Retry me' }, token);
    expect(db.getSnapshot().error).toBeNull();
    expect(db.getSnapshot().state.history).toHaveLength(2);
  });
  it('refuses new writes and restore at the revision limit without damaging stored data', async () => {
    const factory = new IDBFactory(); const name = crypto.randomUUID();
    const state = { ...added(), revision: Number.MAX_SAFE_INTEGER };
    await seed(factory, name, state); const db = store(factory, name); await db.load();
    await expect(db.dispatch({ type: 'updateSettings', patch: { theme: 'light' } })).rejects.toThrow(/revision limit/);
    await expect(db.importBackup(JSON.stringify(initialState()))).rejects.toThrow(/revision limit/);
    expect(db.getSnapshot().state).toEqual(state);
    const reopened = store(factory, name); await reopened.load(); expect(reopened.getSnapshot().state).toEqual(state);
  });
  it('restoring a maximum-revision backup into a fresh profile remains recoverable', async () => {
    const db = store(); await db.load(); await db.importBackup(JSON.stringify({ ...added(), revision: Number.MAX_SAFE_INTEGER }));
    expect(db.getSnapshot().state.revision).toBe(1);
    await db.dispatch({ type: 'updateSettings', patch: { theme: 'light' } });
    expect(db.getSnapshot().state.revision).toBe(2);
  });
  it.each([-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER])('rejects invalid next revision %s', (revision) => {
    expect(() => nextRevision(revision)).toThrow();
  });
  it('a disposed connection cannot silently write to the library', async () => {
    const db = store(); await db.load(); db.dispose();
    await expect(db.dispatch({ type: 'addMedia', media: media() })).rejects.toThrow(/closed/);
  });
  it('undefined settings do not erase required values or invalidate Undo', async () => {
    const db = store(); await db.load(); await db.dispatch({ type: 'addMedia', media: media() });
    await db.incrementProgress(media().id); const before = db.getSnapshot();
    await db.dispatch({ type: 'updateSettings', patch: { theme: undefined } });
    expect(db.getSnapshot().state).toEqual(before.state);
    expect(db.getSnapshot().undo).toEqual(before.undo);
    expect(() => parseBackup(db.exportBackup())).not.toThrow();
  });
  it('rejects unknown settings before they make the next startup unreadable', async () => {
    const db = store(); await db.load(); const before = db.exportBackup();
    await expect(db.dispatch({ type: 'updateSettings', patch: { unknown: true } } as unknown as LibraryAction)).rejects.toThrow(/not supported/);
    expect(db.exportBackup()).toBe(before);
  });
});

describe('identity, bookmarks, limits and history', () => {
  it('keeps the advanced episode and its minute together when merging', () => {
    let state = added(); state = reduceLibrary(state, { type: 'addMedia', media: media('two') }, time);
    state = change(state, { episodesWatched: 2, season: 1, episode: 2, positionMinutes: 40 });
    state = change(state, { episodesWatched: 10, season: 3, episode: 2, positionMinutes: 5 }, media('two').id);
    const merged = reduceLibrary(state, { type: 'mergeMedia', keepId: media().id, removeId: media('two').id });
    expect(merged.progress[media().id]).toMatchObject({ episodesWatched: 10, season: 3, episode: 2, positionMinutes: 5 });
    expect(merged.history.at(-1)?.progress).toEqual(merged.progress[media().id]);
    expect(merged.history.some((event) => event.progress.positionMinutes === 40)).toBe(true);
    expect(validateBackup(merged)).toEqual(merged);
  });
  it('uses the newer intact bookmark when movie counts are tied', () => {
    const one = media('one', 'movie'); const two = media('two', 'movie');
    let state = added(one); state = reduceLibrary(state, { type: 'addMedia', media: two }, time);
    state = change(state, { positionMinutes: 70 }, one.id, time);
    state = change(state, { positionMinutes: 12 }, two.id, later);
    state = reduceLibrary(state, { type: 'mergeMedia', keepId: one.id, removeId: two.id });
    expect(state.progress[one.id].positionMinutes).toBe(12);
  });
  it('preserves confirmed cross-provider progress when a first save reveals an existing identity', () => {
    const tv: Media = { ...media(), id: 'tvmaze:1', providerId: '1', provider: 'tvmaze', kind: 'tv', externalIds: { imdb: 'tt1234567' } };
    const tmdb: Media = { ...tv, id: 'tmdb:tv:2', providerId: '2', provider: 'tmdb' };
    let state = added(tv); state = change(state, { status: 'completed', episodesWatched: 12 }, tv.id);
    const unsaved = progressVersion(initialState(), tmdb).token;
    expect(() => saveTitleProgress(state, tmdb, { episodesWatched: 0 }, unsaved)).toThrow(ProgressConflictError);
    const current = progressVersion(state, tmdb);
    const next = saveTitleProgress(state, tmdb, { notes: 'Reviewed' }, current.token);
    expect(Object.keys(next.media)).toEqual([tv.id]);
    expect(next.progress[tv.id]).toMatchObject({ status: 'completed', episodesWatched: 12, notes: 'Reviewed' });
  });
  it('accepts 200 selected titles and rejects 201 without partial writes', async () => {
    const db = store(); await db.load(); const titles = Array.from({ length: 200 }, (_, index) => media(String(index)));
    await db.addSelection(titles, { name: 'Large list', id: 'list:large' });
    expect(db.getSnapshot().state.playlists.find((list) => list.id === 'list:large')?.mediaIds).toHaveLength(200);
    const before = db.exportBackup();
    await expect(db.addSelection([...titles, media('overflow')], { name: 'Too many', id: 'list:too-many' })).rejects.toThrow(/200/);
    expect(db.exportBackup()).toBe(before);
  });
  it('a repeated 200-item selection does not add duplicate history or reset progress', () => {
    let state = added(); state = change(state, { episodesWatched: 99 });
    const next = addSelection(state, Array.from({ length: 200 }, () => media()), { playlistId: 'watch-later' });
    expect(next.history).toEqual(state.history); expect(next.progress).toEqual(state.progress);
    expect(next.playlists[0].mediaIds).toEqual([media().id]);
  });
  it('unknown totals stay unknown when explicitly completing a title', () => {
    const completed = change(added(), { status: 'completed' });
    expect(completed.media[media().id].totalEpisodes).toBeUndefined();
    expect(completed.progress[media().id].episodesWatched).toBe(0);
    expect(() => validateBackup(completed)).not.toThrow();
  });
  it.each([
    { episodesWatched: -1 }, { episodesWatched: 1.5 }, { episodesWatched: Infinity },
    { season: -1 }, { episode: NaN }, { positionMinutes: -1 }, { userRating: 11 },
  ])('invalid progress is rejected without mutating the prior state: %j', (patch) => {
    const state = added(); const copy = structuredClone(state);
    expect(() => change(state, patch)).toThrow(); expect(state).toEqual(copy);
  });
  it('all milestones remain unlocked after corrections without counting completions twice', () => {
    let state = initialState();
    for (let index = 0; index < 25; index++) {
      const item = media(String(index));
      state = reduceLibrary(state, { type: 'addMedia', media: item });
      state = change(state, { status: 'completed', episodesWatched: 4 }, item.id);
    }
    state = reduceLibrary(state, { type: 'createPlaylist', name: 'Second', id: 'list:2' });
    state = reduceLibrary(state, { type: 'createPlaylist', name: 'Third', id: 'list:3' });
    expect(Object.keys(state.achievements)).toHaveLength(8);
    state = change(state, { status: 'watching', episodesWatched: 0 }, media('0').id);
    state = change(state, { status: 'completed', episodesWatched: 4 }, media('0').id);
    expect(getAchievementMetrics(state)).toMatchObject({ titles: 25, episodes: 100 });
    expect(Object.keys(state.achievements)).toHaveLength(8);
  });
  it('rejects prototype-polluting backups without modifying global objects', () => {
    const json = JSON.stringify(initialState()).replace('"version":2', '"version":2,"__proto__":{"polluted":true}');
    expect(() => parseBackup(json)).toThrow();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

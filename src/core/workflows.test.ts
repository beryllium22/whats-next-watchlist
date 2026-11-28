import { describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { initialState, reduceLibrary } from './model';
import { createLibraryStore } from './store';
import { addSelection, bookmarkText, continueWatching, incrementEpisode, MAX_SELECTION, preferredWatchLink, progressUndoFor, undoProgress } from './workflows';
import type { Media } from './types';

const media = (n: number): Media => ({ id: `custom:show${n}`, provider: 'custom', providerId: `show${n}`, kind: 'tv', title: `Show ${n}`, description: '', genres: [], totalEpisodes: 12 });
const withShow = () => reduceLibrary(initialState(), { type: 'addMedia', media: media(1) }, '2026-10-01T00:00:00.000Z');
const time = '2026-10-02T00:00:00.000Z';

describe('atomic multi-title additions', () => {
  it('creates a playlist and adds its titles with one externally visible revision', () => {
    const before = initialState();
    const next = addSelection(before, [media(1), media(2)], { id: 'list:new', name: 'Weekend' });
    expect(next.revision).toBe(before.revision + 1);
    expect(next.playlists.find((p) => p.id === 'list:new')?.mediaIds).toEqual(['custom:show1', 'custom:show2']);
    expect(Object.keys(before.media)).toHaveLength(0);
  });
  it('keeps completed progress and avoids duplicate memberships and history', () => {
    let before = withShow();
    before = reduceLibrary(before, { type: 'setProgress', mediaId: media(1).id, patch: { status: 'completed' } });
    const next = addSelection(before, [media(1), media(1)], { playlistId: 'watch-later' });
    expect(next.playlists[0].mediaIds).toEqual([media(1).id]);
    expect(next.progress[media(1).id]).toEqual(before.progress[media(1).id]);
    expect(next.history).toEqual(before.history);
    expect(addSelection(next, [media(1)], { playlistId: 'watch-later' })).toBe(next);
  });
  it('reconciles verified provider identities within the selection', () => {
    const a: Media = { ...media(1), id: 'tvmaze:1', provider: 'tvmaze', providerId: '1', externalIds: { imdb: 'tt1234567' } };
    const b: Media = { ...a, id: 'tmdb:tv:2', provider: 'tmdb', providerId: '2' };
    const next = addSelection(initialState(), [a, b], { playlistId: 'watch-later' });
    expect(Object.keys(next.media)).toHaveLength(1);
    expect(next.playlists[0].mediaIds).toHaveLength(1);
    expect(next.aliases[b.id]).toBe(a.id);
  });
  it('rejects empty or oversized selections and missing destinations', () => {
    expect(() => addSelection(initialState(), [], { playlistId: 'watch-later' })).toThrow();
    expect(() => addSelection(initialState(), Array(MAX_SELECTION + 1).fill(media(1)), { playlistId: 'watch-later' })).toThrow();
    expect(() => addSelection(initialState(), [media(1)], { playlistId: 'gone' })).toThrow(/no longer exists/);
  });
  it('rolls back both a new playlist and earlier titles when a later item is invalid', async () => {
    const store = createLibraryStore({ indexedDB: new IDBFactory(), broadcast: false });
    await store.load();
    const before = store.exportBackup();
    await expect(store.addSelection([media(1), { ...media(2), title: '' }], { id: 'list:bad', name: 'Atomic' })).rejects.toThrow();
    expect(store.exportBackup()).toBe(before);
    await store.refresh();
    expect(store.exportBackup()).toBe(before);
    store.dispose();
  });
  it('retries an interrupted disk write without a partial playlist or lost progress', async () => {
    const indexedDB = new IDBFactory();
    const store = createLibraryStore({ indexedDB, broadcast: false });
    const fresh = createLibraryStore({ indexedDB, broadcast: false });
    try {
      await store.load();
      await store.dispatch({ type: 'addMedia', media: media(1) });
      await store.dispatch({ type: 'setProgress', mediaId: media(1).id, patch: { episodesWatched: 4 } });
      const before = store.getSnapshot().state;
      const destination = { id: 'list:retry', name: 'Retry queue' };
      const put = IDBObjectStore.prototype.put;
      // Exercise the production transaction and its abort path, not a fake successful store.
      const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore, value, key) {
        const request = put.call(this, value, key);
        this.transaction.abort();
        return request;
      });
      try {
        await expect(store.addSelection([media(1), media(2)], destination)).rejects.toThrow();
        expect(store.getSnapshot().state).toEqual(before);
        await fresh.load();
        expect(fresh.getSnapshot().state).toEqual(before);
        await store.addSelection([media(1), media(2)], destination);
        expect(write).toHaveBeenCalledTimes(2);
      } finally { write.mockRestore(); }
      await fresh.refresh();
      const saved = fresh.getSnapshot().state;
      expect(saved.revision).toBe(before.revision + 1);
      expect(saved.playlists.filter((list) => list.id === destination.id)).toHaveLength(1);
      expect(saved.playlists.find((list) => list.id === destination.id)?.mediaIds).toEqual([media(1).id, media(2).id]);
      expect(saved.progress[media(1).id]).toEqual(before.progress[media(1).id]);
      expect(Object.keys(saved.media)).toHaveLength(2);
    } finally { store.dispose(); fresh.dispose(); }
  });
  it('serializes simultaneous batches from two windows without dropping either', async () => {
    const indexedDB = new IDBFactory();
    const a = createLibraryStore({ indexedDB, broadcast: false });
    const b = createLibraryStore({ indexedDB, broadcast: false });
    await Promise.all([a.load(), b.load()]);
    await Promise.all([a.addSelection([media(1)], { playlistId: 'watch-later' }), b.addSelection([media(2)], { playlistId: 'watch-later' })]);
    await a.refresh();
    expect(new Set(a.getSnapshot().state.playlists[0].mediaIds)).toEqual(new Set([media(1).id, media(2).id]));
    a.dispose(); b.dispose();
  });
});

describe('progress and conservative Undo', () => {
  it('restores every editable field and keeps a correction in the history', () => {
    const before = withShow();
    const after = reduceLibrary(before, { type: 'setProgress', mediaId: media(1).id, patch: { status: 'completed', episode: 12, positionMinutes: 10, notes: 'Changed', userRating: 8 } }, time);
    const receipt = progressUndoFor(before, after, media(1).id)!;
    const undone = undoProgress(after, receipt, '2026-10-03T00:00:00.000Z');
    expect(undone.progress[media(1).id]).toEqual({ ...before.progress[media(1).id], updatedAt: '2026-10-03T00:00:00.000Z' });
    expect(undone.history).toHaveLength(after.history.length + 1);
    expect(undone.achievements).toEqual(after.achievements);
    expect(() => undoProgress(undone, receipt)).toThrow(/changed/);
  });
  it('preserves the original completion date when restoring a completed record', () => {
    const completed = reduceLibrary(withShow(), { type: 'setProgress', mediaId: media(1).id, patch: { status: 'completed' } }, time);
    const watching = reduceLibrary(completed, { type: 'setProgress', mediaId: media(1).id, patch: { status: 'watching' } });
    const undone = undoProgress(watching, progressUndoFor(completed, watching, media(1).id)!);
    expect(undone.progress[media(1).id].completedAt).toBe(time);
  });
  it('does not offer Undo for unchanged progress', () => {
    const before = withShow();
    expect(progressUndoFor(before, reduceLibrary(before, { type: 'setProgress', mediaId: media(1).id, patch: { notes: '' } }), media(1).id)).toBeNull();
  });
  it('rejects an intervening unrelated write rather than replacing newer library state', () => {
    const before = withShow();
    const after = incrementEpisode(before, media(1).id);
    const other = reduceLibrary(after, { type: 'createPlaylist', name: 'Newer list' });
    expect(() => undoProgress(other, progressUndoFor(before, after, media(1).id)!)).toThrow(/changed/);
  });
  it('uses latest persisted counts for concurrent episode increments', async () => {
    const indexedDB = new IDBFactory();
    const a = createLibraryStore({ indexedDB, broadcast: false });
    const b = createLibraryStore({ indexedDB, broadcast: false });
    await a.load(); await a.dispatch({ type: 'addMedia', media: media(1) }); await b.load();
    await Promise.all([a.incrementProgress(media(1).id), b.incrementProgress(media(1).id)]);
    await a.refresh();
    expect(a.getSnapshot().state.progress[media(1).id].episodesWatched).toBe(2);
    a.dispose(); b.dispose();
  });
  it('offers Undo only after success, invalidates it on restore, and keeps it out of backups', async () => {
    const store = createLibraryStore({ indexedDB: new IDBFactory(), broadcast: false });
    await store.load(); await store.dispatch({ type: 'addMedia', media: media(1) });
    await store.incrementProgress(media(1).id);
    expect(store.getSnapshot().undo).not.toBeNull();
    const exported = store.exportBackup();
    expect(JSON.parse(exported)).not.toHaveProperty('undo');
    await store.importBackup(exported);
    expect(store.getSnapshot().undo).toBeNull();
    store.dispose();
  });
  it('checks the database revision on Undo even if a tab has not received the latest broadcast', async () => {
    const indexedDB = new IDBFactory();
    const a = createLibraryStore({ indexedDB, broadcast: false });
    const b = createLibraryStore({ indexedDB, broadcast: false });
    await a.load(); await a.dispatch({ type: 'addMedia', media: media(1) }); await b.load();
    await a.incrementProgress(media(1).id);
    const receipt = a.getSnapshot().undo!;
    await b.incrementProgress(media(1).id);
    await expect(a.undoProgress(receipt)).rejects.toThrow(/changed/);
    await a.refresh();
    expect(a.getSnapshot().state.progress[media(1).id].episodesWatched).toBe(2);
    expect(a.getSnapshot().undo).toBeNull();
    a.dispose(); b.dispose();
  });
  it('does not silently turn completed series back into Watching from a stale button', () => {
    const completed = reduceLibrary(withShow(), { type: 'setProgress', mediaId: media(1).id, patch: { status: 'completed' } });
    expect(() => incrementEpisode(completed, media(1).id)).toThrow(/already complete/);
  });
});

describe('Continue watching', () => {
  it('shows only Watching titles, newest first, with case-insensitive search', () => {
    let state = addSelection(initialState(), [media(1), media(2), media(3)], { playlistId: 'watch-later' });
    state = reduceLibrary(state, { type: 'setProgress', mediaId: media(1).id, patch: { status: 'watching' } }, '2026-10-01T00:00:00.000Z');
    state = reduceLibrary(state, { type: 'setProgress', mediaId: media(2).id, patch: { status: 'watching' } }, time);
    expect(continueWatching(state).map((m) => m.id)).toEqual([media(2).id, media(1).id]);
    expect(continueWatching(state, ' SHOW 1 ').map((m) => m.id)).toEqual([media(1).id]);
  });
  it('does not claim unknown bookmarks or a player resume capability', () => {
    const state = withShow();
    expect(bookmarkText(media(1), state.progress[media(1).id])).toBe('No episode bookmark saved');
    expect(bookmarkText({ ...media(1), kind: 'movie' }, state.progress[media(1).id])).toBe('No playback position saved');
  });
  it('prefers direct title links, otherwise encoded search or home, without mutating progress', () => {
    const state = withShow();
    state.watchSites = { sites: [{ id: 'site:own', name: 'My server', url: 'https://example.com/', searchUrl: 'https://example.com/search?q={title}' }], preferredSiteId: 'site:own', links: [] };
    const before = JSON.stringify(state.progress);
    expect(preferredWatchLink(state, media(1))?.url).toBe('https://example.com/search?q=Show%201');
    state.watchSites.links.push({ mediaId: media(1).id, siteId: 'site:own', url: 'https://example.com/show/1' });
    expect(preferredWatchLink(state, media(1))?.label).toBe('Open title on My server');
    expect(preferredWatchLink(state, media(1))?.url).toBe('https://example.com/show/1');
    expect(JSON.stringify(state.progress)).toBe(before);
    state.watchSites.preferredSiteId = null;
    expect(preferredWatchLink(state, media(1))).toBeNull();
  });
});

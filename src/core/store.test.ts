import { afterEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createLibraryStore } from './store';
import type { Media } from './types';

const stores: ReturnType<typeof createLibraryStore>[] = [];
const show = (id: number): Media => ({
  id: `tvmaze:${id}`,
  provider: 'tvmaze',
  providerId: String(id),
  kind: 'tv',
  title: `Story ${id}`,
  description: '',
  genres: [],
});
const create = (indexedDB: IDBFactory, dbName = 'test') => {
  const store = createLibraryStore({ indexedDB, dbName, broadcast: false });
  stores.push(store);
  return store;
};
afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
});

describe('transactional persistence', () => {
  it('restores progress and shared playlist identity after a fresh connection', async () => {
    const indexedDB = new IDBFactory();
    const first = create(indexedDB);
    await first.load();
    await first.dispatch({ type: 'addMedia', media: show(1), playlistId: 'watch-later' });
    await first.dispatch({
      type: 'setProgress',
      mediaId: 'tvmaze:1',
      patch: { episodesWatched: 4, season: 2, episode: 1, positionMinutes: 12.5 },
    });
    const second = create(indexedDB);
    await second.load();
    expect(second.getSnapshot().state.progress['tvmaze:1']).toMatchObject({
      episodesWatched: 4,
      season: 2,
      episode: 1,
      positionMinutes: 12.5,
    });
    expect(second.getSnapshot().state.playlists[0].mediaIds).toEqual(['tvmaze:1']);
  });

  it('serializes writes from concurrent app windows without losing either title', async () => {
    const indexedDB = new IDBFactory();
    const first = create(indexedDB);
    const second = create(indexedDB);
    await Promise.all([first.load(), second.load()]);
    await Promise.all([
      first.dispatch({ type: 'addMedia', media: show(1) }),
      second.dispatch({ type: 'addMedia', media: show(2) }),
    ]);
    await first.refresh();
    expect(Object.keys(first.getSnapshot().state.media).sort()).toEqual(['tvmaze:1', 'tvmaze:2']);
    expect(first.getSnapshot().state.history).toHaveLength(2);
  });

  it('rolls back invalid mutations and never publishes them as saved', async () => {
    const indexedDB = new IDBFactory();
    const store = create(indexedDB);
    await store.load();
    await store.dispatch({ type: 'addMedia', media: show(1) });
    const revision = store.getSnapshot().state.revision;
    await expect(
      store.dispatch({ type: 'setProgress', mediaId: 'tvmaze:1', patch: { episodesWatched: NaN } }),
    ).rejects.toThrow(/not saved/);
    expect(store.getSnapshot().state.revision).toBe(revision);
    expect(store.getSnapshot().state.progress['tvmaze:1'].episodesWatched).toBe(0);
    const fresh = create(indexedDB);
    await fresh.load();
    expect(fresh.getSnapshot().state.revision).toBe(revision);
  });

  it('rejects a malformed import without altering existing data and restores valid backups atomically', async () => {
    const indexedDB = new IDBFactory();
    const store = create(indexedDB);
    await store.load();
    await store.dispatch({ type: 'addMedia', media: show(1) });
    const backup = store.exportBackup();
    await expect(store.importBackup('{"version":999}')).rejects.toThrow(/version/);
    expect(Object.keys(store.getSnapshot().state.media)).toEqual(['tvmaze:1']);
    await store.dispatch({ type: 'addMedia', media: show(2) });
    const revision = store.getSnapshot().state.revision;
    await store.importBackup(backup);
    expect(Object.keys(store.getSnapshot().state.media)).toEqual(['tvmaze:1']);
    expect(store.getSnapshot().state.revision).toBe(revision + 1);
    expect(store.exportBackup()).not.toContain('token');
  });

  it('makes unavailable persistence a visible failure', async () => {
    const denied = {
      open() {
        throw new DOMException('Storage access denied', 'SecurityError');
      },
    } as unknown as IDBFactory;
    const store = create(denied);
    await expect(store.load()).rejects.toThrow(/not saved/);
    expect(store.getSnapshot().ready).toBe(false);
    expect(store.getSnapshot().error).toMatch(/Storage access denied/);
  });

  it('refuses a damaged database envelope instead of overwriting it', async () => {
    const indexedDB = new IDBFactory();
    const store = create(indexedDB);
    await store.load();
    await store.dispatch({ type: 'addMedia', media: show(2) });
    const backup = store.exportBackup();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('test', 1);
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction('library', 'readwrite');
        transaction.objectStore('library').put({ version: 999, revision: 0 }, 'current');
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
        transaction.onerror = () => {
          database.close();
          reject(transaction.error);
        };
      };
      request.onerror = () => reject(request.error);
    });
    await expect(store.dispatch({ type: 'addMedia', media: show(1) })).rejects.toThrow(/damaged/);
    expect(Object.keys(store.getSnapshot().state.media)).toEqual(['tvmaze:2']);
    await store.importBackup(backup);
    expect(store.getSnapshot().error).toBeNull();
    expect(Object.keys(store.getSnapshot().state.media)).toEqual(['tvmaze:2']);
    const recovered = create(indexedDB);
    await recovered.load();
    expect(Object.keys(recovered.getSnapshot().state.media)).toEqual(['tvmaze:2']);
  });
});

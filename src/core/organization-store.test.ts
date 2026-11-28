import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createLibraryStore } from './store';
import type { Media } from './types';
import { defaultSmartCriteria } from './organization';
const title: Media = {
  id: 'custom:one',
  provider: 'custom',
  providerId: 'one',
  kind: 'movie',
  title: 'One',
  description: '',
  genres: [],
};
it('persists filters and bulk operations; conflicting windows cannot undo newer data', async () => {
  const indexedDB = new IDBFactory();
  const a = createLibraryStore({ indexedDB, dbName: 'org', broadcast: false });
  const b = createLibraryStore({ indexedDB, dbName: 'org', broadcast: false });
  try {
    await a.load();
    await a.dispatch({ type: 'addMedia', media: title, playlistId: 'watch-later' });
    await a.applyOrganization({
      type: 'saveFilter',
      filter: {
        id: 'filter:1',
        name: 'Movies',
        criteria: { ...defaultSmartCriteria(), kind: 'movie' },
      },
    });
    await b.load();
    expect(b.getSnapshot().state.savedFilters?.[0].name).toBe('Movies');
    const revision = a.getSnapshot().state.revision;
    await a.applyOrganization({
      type: 'bulkStatus',
      mediaIds: [title.id],
      status: 'on_hold',
      expectedRevision: revision,
    });
    const receipt = a.getSnapshot().organizationUndo!;
    expect(receipt).toBeTruthy();
    await b.dispatch({ type: 'createPlaylist', name: 'Other window' });
    await expect(a.undoOrganization(receipt)).rejects.toThrow(/changed/);
    const c = createLibraryStore({ indexedDB, dbName: 'org', broadcast: false });
    await c.load();
    expect(c.getSnapshot().state.progress[title.id].status).toBe('on_hold');
    expect(c.getSnapshot().state.playlists.some((p) => p.name === 'Other window')).toBe(true);
    c.dispose();
  } finally {
    a.dispose();
    b.dispose();
  }
});
it('successful bulk undo restores membership and preserves monotonic revision', async () => {
  const store = createLibraryStore({ indexedDB: new IDBFactory(), broadcast: false });
  try {
    await store.load();
    await store.dispatch({ type: 'addMedia', media: title, playlistId: 'watch-later' });
    const before = store.getSnapshot().state;
    await store.applyOrganization({
      type: 'bulkRemove',
      mediaIds: [title.id],
      playlistId: 'watch-later',
      expectedRevision: before.revision,
    });
    const receipt = store.getSnapshot().organizationUndo!;
    expect(store.getSnapshot().state.playlists[0].mediaIds).toEqual([]);
    await store.undoOrganization(receipt);
    expect(store.getSnapshot().state.playlists[0].mediaIds).toEqual([title.id]);
    expect(store.getSnapshot().state.revision).toBe(before.revision + 2);
    expect(store.getSnapshot().organizationUndo).toBeNull();
  } finally {
    store.dispose();
  }
});

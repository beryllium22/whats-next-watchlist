import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { createLibraryStore } from './store';
import type { Media } from './types';

const title = (value: string): Media => ({
  id: `custom:${value}`, provider: 'custom', providerId: value, kind: 'custom', title: value, description: '', genres: [],
});

it('undoes only playlist membership at its original position and keeps other changes', async () => {
  const store = createLibraryStore({ indexedDB: new IDBFactory(), broadcast: false });
  const first = title('first'), middle = title('middle'), last = title('last');
  try {
    await store.load();
    for (const media of [first, middle, last]) await store.dispatch({ type: 'addMedia', media, playlistId: 'watch-later' });
    const receipt = (await store.removePlaylistTitle('watch-later', middle))!;
    expect(receipt).toBeTruthy();
    expect(store.getSnapshot().state.playlists[0].mediaIds).toEqual([first.id, last.id]);
    await store.dispatch({ type: 'setProgress', mediaId: middle.id, patch: { notes: 'keep', episodesWatched: 4 } });
    expect(await store.undoPlaylistRemoval(receipt)).toBe(true);
    expect(store.getSnapshot().state.playlists[0].mediaIds).toEqual([first.id, middle.id, last.id]);
    expect(store.getSnapshot().state.progress[middle.id].notes).toBe('keep');
    expect(store.getSnapshot().state.progress[middle.id].episodesWatched).toBe(4);
    expect(await store.undoPlaylistRemoval(receipt)).toBe(false);
    const stale = (await store.removePlaylistTitle('watch-later', middle))!;
    await store.dispatch({ type: 'removeFromPlaylist', playlistId: 'watch-later', mediaId: last.id });
    expect(await store.undoPlaylistRemoval(stale)).toBe(false);
    expect(store.getSnapshot().state.playlists[0].mediaIds).toEqual([first.id]);
  } finally { store.dispose(); }
});

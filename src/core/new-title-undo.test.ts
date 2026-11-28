import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createLibraryStore } from './store';
import { progressVersion } from './progress-edit';
import type { Media } from './types';

it('Undo also restores initial progress on a newly saved title without deleting the title', async () => {
  const db = createLibraryStore({ indexedDB: new IDBFactory(), broadcast: false });
  const media: Media = { id: 'custom:new', providerId: 'new', provider: 'custom', kind: 'custom', title: 'New title', description: '', genres: [] };
  try {
    await db.load();
    await db.saveProgress(media, { status: 'completed', episodesWatched: 3 }, progressVersion(db.getSnapshot().state, media).token);
    const receipt = db.getSnapshot().undo;
    expect(receipt).not.toBeNull();
    await db.undoProgress(receipt!);
    expect(db.getSnapshot().state.progress[media.id]).toMatchObject({ status: 'planned', episodesWatched: 0, completedAt: null });
    expect(db.getSnapshot().state.media[media.id]).toEqual(media);
    expect(db.getSnapshot().state.history).toHaveLength(3);
  } finally { db.dispose(); }
});

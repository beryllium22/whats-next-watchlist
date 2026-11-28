import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { initialState } from './model';
import { defaultSmartCriteria, reduceOrganization, validateSavedFilters } from './organization';
import { parseBackup, validateBackup } from './backup';
import { archiveLines, parseBackupFile, serializeBackup } from './backup-file';
import { createLibraryStore } from './store';

function legacyState() {
  const state = initialState();
  state.savedFilters = [
    { id: 'filter:capital', name: 'I', criteria: { ...defaultSmartCriteria(), kind: 'tv' } },
    { id: 'filter:small', name: 'i', criteria: { ...defaultSmartCriteria(), kind: 'movie' } },
  ];
  return state;
}

describe('persisted filter names from locale-dependent releases', () => {
  it('retains both names, IDs and criteria through JSON and archive round trips', async () => {
    const state = legacyState();
    // These names had distinct Turkish folds in the released implementation.
    expect(state.savedFilters!.map((f) => f.name.toLocaleLowerCase('tr'))).toEqual(['ı', 'i']);
    expect(validateBackup(state)).toEqual(state);
    expect(parseBackup(serializeBackup(state))).toEqual(state);
    expect(await parseBackupFile(new Blob([...archiveLines(state)]))).toEqual(state);
  });

  it('loads a previously persisted library, allows unrelated writes, and imports without loss', async () => {
    const factory = new IDBFactory();
    const state = legacyState();
    await new Promise<void>((resolve, reject) => {
      const request = factory.open('legacy-names', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('library');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('library', 'readwrite');
        tx.objectStore('library').put(state, 'current');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => reject(tx.error);
      };
    });
    const store = createLibraryStore({
      indexedDB: factory,
      dbName: 'legacy-names',
      broadcast: false,
    });
    const restored = createLibraryStore({
      indexedDB: factory,
      dbName: 'restored-names',
      broadcast: false,
    });
    try {
      await store.load();
      expect(store.getSnapshot().state.savedFilters).toEqual(state.savedFilters);
      await store.dispatch({ type: 'createPlaylist', name: 'Unrelated list' });
      expect(parseBackup(store.exportBackup()).savedFilters).toEqual(state.savedFilters);
      await restored.load();
      await restored.importBackup(store.exportBackup());
      expect(restored.getSnapshot().state.savedFilters).toEqual(state.savedFilters);
      await restored.importBackup(new Blob([...archiveLines(state)]));
      expect(restored.getSnapshot().state.savedFilters).toEqual(state.savedFilters);
    } finally {
      store.dispose();
      restored.dispose();
    }
  });

  it('permits criteria edits and unrelated additions without permitting new ambiguous names', () => {
    let state = legacyState();
    state = reduceOrganization(state, {
      type: 'saveFilter',
      filter: {
        ...state.savedFilters![0],
        criteria: { ...defaultSmartCriteria(), query: 'Istanbul' },
      },
    });
    expect(state.savedFilters!.find((f) => f.id === 'filter:capital')!.name).toBe('I');
    expect(state.savedFilters!.find((f) => f.id === 'filter:small')!.criteria.kind).toBe('movie');
    state = reduceOrganization(state, {
      type: 'saveFilter',
      filter: {
        id: 'filter:new',
        name: 'Other',
        criteria: defaultSmartCriteria(),
      },
    });
    expect(state.savedFilters).toHaveLength(3);
    expect(() =>
      reduceOrganization(state, {
        type: 'saveFilter',
        filter: {
          id: 'filter:bad',
          name: ' i ',
          criteria: defaultSmartCriteria(),
        },
      }),
    ).toThrow(/already exists/);
    expect(() =>
      reduceOrganization(state, {
        type: 'saveFilter',
        filter: {
          ...state.savedFilters!.find((f) => f.id === 'filter:new')!,
          name: 'I',
        },
      }),
    ).toThrow(/already exists/);
    expect(() =>
      validateSavedFilters([state.savedFilters![0], state.savedFilters![0]], { persisted: true }),
    ).toThrow();
    expect(() =>
      validateSavedFilters(
        [state.savedFilters![0], { ...state.savedFilters![0], id: 'filter:duplicate' }],
        { persisted: true },
      ),
    ).toThrow();
  });
});

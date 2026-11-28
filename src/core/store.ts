import { createWatchlistFile, applyWatchlistImport } from './watchlist-sharing';
import type { WatchlistImportPlan } from './watchlist-sharing';
import { createListsFile, mergeListsFile } from './lists-file';
import type { ListsFile } from './lists-file';
import { reduceOrganization, undoOrganization as restoreOrganization } from './organization';
import type { OrganizationAction, OrganizationUndo } from './organization';
import { assertLibraryCapacity, parseBackup, validateBackup } from './backup';
import { createBackupFile, parseBackupFile, serializeBackup } from './backup-file';
import { getProgress, initialState, reduceLibrary, resolveMediaId } from './model';
import { addSelection, incrementEpisode, progressUndoFor, undoProgress } from './workflows';
import { nextRevision, ProgressConflictError, progressVersion, saveTitleProgress } from './progress-edit';
import type { PlaylistDestination, ProgressUndo } from './workflows';
import type { LibraryAction, LibraryState, Media, WatchProgress } from './types';

class BackupConflictError extends Error {}

export interface LibrarySnapshot {
  state: LibraryState;
  ready: boolean;
  error: string | null;
  undo: ProgressUndo | null;
  organizationUndo: OrganizationUndo | null;
}
export interface PlaylistRemoval {
  playlistId: string;
  mediaId: string;
  title: string;
  index: number;
  afterIds: readonly string[];
}

export interface StoreOptions {
  indexedDB?: IDBFactory;
  dbName?: string;
  broadcast?: boolean;
}

/** Every mutation reads and writes in one IDB transaction, including writes from another tab. */
export function createLibraryStore(options: StoreOptions = {}) {
  const dbName = options.dbName ?? 'whats-next-library';
  const factory = options.indexedDB ?? globalThis.indexedDB;
  let snapshot: LibrarySnapshot = { state: initialState(), ready: false, error: null, undo: null, organizationUndo: null };
  let databasePromise: Promise<IDBDatabase> | undefined;
  let loadPromise: Promise<void> | undefined;
  let database: IDBDatabase | undefined;
  let channel: BroadcastChannel | undefined;
  let disposed = false;
  const listeners = new Set<() => void>();

  function emit(next: LibrarySnapshot) {
    if (disposed) return;
    snapshot = next;
    for (const listener of listeners) listener();
  }
  function report(error: unknown): Error {
    const cause = error instanceof Error ? error : new Error('The local database could not be updated.');
    const message = cause.message.startsWith('Your change was not saved.')
      ? cause.message
      : cause.name === 'QuotaExceededError'
        ? 'Your device could not save this change because storage is full. Export a backup and free some space.'
        : `Your change was not saved. ${cause.message}`;
    emit({ ...snapshot, error: message });
    return new Error(message, { cause });
  }
  function openDatabase(): Promise<IDBDatabase> {
    if (disposed) return Promise.reject(new Error('This library connection is closed. Reopen the app to make changes.'));
    if (databasePromise) return databasePromise;
    databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (!factory) {
        reject(new Error('Local storage is unavailable. Use a regular browser window or the desktop app.'));
        return;
      }
      let settled = false;
      let request: IDBOpenDBRequest;
      try { request = factory.open(dbName, 1); } catch (error) { reject(error); return; }
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('library')) request.result.createObjectStore('library');
      };
      request.onblocked = () => {
        settled = true;
        reject(new Error('Another app window is blocking the database. Close it and retry.'));
      };
      request.onerror = () => { settled = true; reject(request.error ?? new Error('Could not open your local library.')); };
      request.onsuccess = () => {
        if (settled || disposed) {
          request.result.close(); reject(new Error('The database connection was closed.')); return;
        }
        database = request.result;
        database.onversionchange = () => { database?.close(); database = undefined; databasePromise = undefined; };
        resolve(database);
      };
    }).catch((error: unknown) => { databasePromise = undefined; throw error; });
    return databasePromise;
  }
  function readState(value: unknown, forceValidation: boolean): LibraryState {
    if (value === undefined) return initialState();
    const stored = value as Omit<LibraryState, 'version'> & { version: number };
    const record = (value: unknown) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
    if (!record(value) || (stored.version !== 1 && stored.version !== 2) || !Number.isSafeInteger(stored.revision) || stored.revision < 0 ||
      !record(stored.media) || !record(stored.progress) || !record(stored.aliases) || !record(stored.achievements) ||
      !record(stored.settings) || !Array.isArray(stored.playlists) || !Array.isArray(stored.history))
      throw new Error('Your saved library has an unsupported or damaged structure. Restore a valid backup.');
    if (stored.version !== 2 || forceValidation || !snapshot.ready || stored.revision !== snapshot.state.revision) return validateBackup(stored);
    return stored as LibraryState;
  }
  function transaction(db: IDBDatabase, update?: (state: LibraryState) => LibraryState, forceValidation = false): Promise<LibraryState> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('library', update ? 'readwrite' : 'readonly');
      const table = tx.objectStore('library');
      const request = table.get('current');
      let result: LibraryState | undefined;
      let failure: unknown;
      request.onsuccess = () => {
        try {
          const current = readState(request.result, forceValidation);
          result = update ? update(current) : current;
          if (update && result !== current) {
            // One disk commit has one revision, even when composed reducers use several steps.
            result = { ...result, revision: nextRevision(current.revision) };
            assertLibraryCapacity(result);
          }
          if (update && (result !== current || request.result === undefined || (request.result.version === 1 && result.version === 2))) table.put(result, 'current');
        } catch (error) { failure = error; tx.abort(); }
      };
      tx.oncomplete = () => result ? resolve(result) : reject(new Error('The saved library could not be read.'));
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('Saving was interrupted. Please try again.'));
      tx.onerror = () => { failure ??= tx.error; };
    });
  }
  function accept(state: LibraryState, receipt: ProgressUndo | null = snapshot.undo) {
    if (snapshot.ready && state.revision < snapshot.state.revision) return;
    const undo = receipt?.expectedRevision === state.revision ? receipt : null;
    if (snapshot.ready && !snapshot.error && state.revision === snapshot.state.revision && undo === snapshot.undo) return;
    emit({ state, ready: true, error: null, undo, organizationUndo: snapshot.organizationUndo?.expectedRevision === state.revision ? snapshot.organizationUndo : null });
  }
  async function refresh() {
    if (!snapshot.ready || disposed) return;
    try { accept(await transaction(await openDatabase())); } catch (error) { report(error); }
  }
  function connectEvents() {
    if (options.broadcast !== false && typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined' && !channel) {
      channel = new BroadcastChannel(`${dbName}:changes`);
      channel.onmessage = () => { void refresh(); };
    }
    if (typeof window !== 'undefined') window.addEventListener('focus', refresh);
  }
  async function load(): Promise<void> {
    if (disposed) throw new Error('This library connection is closed.');
    if (snapshot.ready && !snapshot.error) return;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try { accept(await transaction(await openDatabase(), (state) => state, true)); connectEvents(); }
      catch (error) { throw report(error); }
      finally { loadPromise = undefined; }
    })();
    return loadPromise;
  }
  async function commit(update: (state: LibraryState) => LibraryState, progressTarget?: string | Media): Promise<LibraryState> {
    try {
      if (!snapshot.ready) await load();
      let receipt: ProgressUndo | null = null;
      const state = await transaction(await openDatabase(), (current) => {
        const next = update(current);
        const id = progressTarget ? resolveMediaId(current, progressTarget) : undefined;
        if (id) receipt = progressUndoFor(current, next, id);
        else if (progressTarget) {
          const createdId = resolveMediaId(next, progressTarget);
          const event = next.history.at(-1);
          if (createdId && event?.mediaId === createdId && event.type !== 'added') {
            receipt = { mediaId: createdId, title: next.media[createdId].title,
              expectedRevision: next.revision, before: { ...getProgress(current, createdId) } };
          }
        }
        // Keep the receipt aligned with the single revision that will be persisted.
        if (receipt && next !== current) receipt = { ...receipt, expectedRevision: nextRevision(current.revision) };
        return next;
      });
      accept(state, receipt ?? snapshot.undo);
      try { channel?.postMessage({ revision: state.revision }); } catch { /* Focus refresh catches up. */ }
      return state;
    } catch (error) {
      if (error instanceof ProgressConflictError) {
        // A stale edit is not a disk failure. Refresh the UI while retaining its draft.
        await refresh();
        throw error;
      }
      throw report(error);
    }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    load,
    applyOrganization: async (action: OrganizationAction): Promise<void> => {
      let receipt: OrganizationUndo | null = null;
      const saved = await commit((current) => {
        const next = reduceOrganization(current, action);
        if (next !== current && (action.type === 'bulkStatus' || action.type === 'bulkRemove')) receipt = { before: current, expectedRevision: nextRevision(current.revision), label: action.type === 'bulkStatus' ? 'Bulk status change' : 'Playlist removal' };
        return next;
      });
      if (receipt && saved.revision === (receipt as OrganizationUndo).expectedRevision && snapshot.state.revision === saved.revision) emit({ ...snapshot, organizationUndo: receipt });
    },
    undoOrganization: async (receipt: OrganizationUndo): Promise<void> => { await commit(current => restoreOrganization(current, receipt)); },
    dismissOrganizationUndo: () => { if (snapshot.organizationUndo) emit({ ...snapshot, organizationUndo: null }); },
    removePlaylistTitle: async (playlistId: string, media: Media): Promise<PlaylistRemoval | null> => {
      let receipt: PlaylistRemoval | null = null;
      await commit((current) => {
        const id = resolveMediaId(current, media);
        const list = current.playlists.find((item) => item.id === playlistId);
        const index = id && list ? list.mediaIds.indexOf(id) : -1;
        if (!id || !list || index < 0) return current;
        const next = reduceLibrary(current, { type: 'removeFromPlaylist', playlistId, mediaId: id });
        receipt = { playlistId, mediaId: id, title: current.media[id].title, index,
          afterIds: list.mediaIds.filter((member) => member !== id) };
        return next;
      });
      return receipt;
    },
    undoPlaylistRemoval: async (receipt: PlaylistRemoval): Promise<boolean> => {
      let restored = false;
      await commit((current) => {
        const list = current.playlists.find((item) => item.id === receipt.playlistId);
        if (!list || !Object.hasOwn(current.media, receipt.mediaId) ||
            list.mediaIds.length !== receipt.afterIds.length ||
            list.mediaIds.some((id, index) => id !== receipt.afterIds[index])) return current;
        const mediaIds = [...list.mediaIds];
        mediaIds.splice(receipt.index, 0, receipt.mediaId);
        restored = true;
        return { ...current, playlists: current.playlists.map((item) => item === list
          ? { ...list, mediaIds, updatedAt: new Date().toISOString() } : item) };
      });
      return restored;
    },
    dispatch: async (action: LibraryAction): Promise<void> => {
      await commit((state) => reduceLibrary(state, action), action.type === 'setProgress' ? action.mediaId : undefined);
    },
    saveProgress: async (media: Media, patch: Partial<WatchProgress>, expectedToken: string) => {
      const saved = await commit((state) => saveTitleProgress(state, media, patch, expectedToken), media);
      return progressVersion(saved, media);
    },
    addSelection: async (items: readonly Media[], destination: PlaylistDestination): Promise<void> => { await commit((state) => addSelection(state, items, destination)); },
    incrementProgress: async (mediaId: string): Promise<void> => { await commit((state) => incrementEpisode(state, mediaId), mediaId); },
    undoProgress: async (receipt: ProgressUndo): Promise<void> => { await commit((state) => undoProgress(state, receipt)); },
    dismissUndo: () => { if (snapshot.undo) emit({ ...snapshot, undo: null }); },
    exportWatchlistFile: async (playlistId: string) => {
      if (!snapshot.ready) throw new Error('Wait until your library has loaded before exporting.');
      const current = await transaction(await openDatabase(), undefined, true);
      accept(current);
      return createWatchlistFile(current, playlistId);
    },
    importWatchlistFile: async (plan: WatchlistImportPlan): Promise<void> => {
      await commit(current => applyWatchlistImport(current, plan).state);
    },
    exportListsFile: async () => {
      if (!snapshot.ready) throw new Error('Wait until your library has loaded before exporting lists.');
      const current = await transaction(await openDatabase(), undefined, true);
      accept(current);
      return createListsFile(current);
    },
    importListsFile: async (input: ListsFile, expectedRevision: number): Promise<void> => {
      await commit(current => {
        if (current.revision !== expectedRevision) throw new Error('Your library changed since the lists preview. Preview the file again before importing.');
        return mergeListsFile(current, input, undefined, 'shared').state;
      });
    },
    exportBackup: (): string => {
      if (!snapshot.ready) throw new Error('Wait until your library has loaded before exporting it.');
      return serializeBackup(snapshot.state);
    },
    exportBackupFile: async (signal?: AbortSignal) => {
      if (!snapshot.ready) throw new Error('Wait until your library has loaded before exporting it.');
      // Read persisted data, including writes from a window whose broadcast has not arrived.
      const current = await transaction(await openDatabase(), undefined, true);
      accept(current);
      return { ...await createBackupFile(current, signal), revision: current.revision };
    },
    importBackup: async (input: string | Blob, signal?: AbortSignal, previewRevision?: number): Promise<void> => {
      // Capture the persisted revision at confirmation time, including a damaged library
      // that needs recovery. Do not rely on a possibly stale renderer snapshot.
      const startingDatabase = await openDatabase();
      const expectedRevision = await new Promise<number>((resolve, reject) => {
        const tx = startingDatabase.transaction('library', 'readonly');
        const request = tx.objectStore('library').get('current');
        let captured = 0;
        request.onsuccess = () => {
          const revision = request.result?.revision;
          captured = typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
        };
        request.onerror = () => reject(request.error);
        tx.oncomplete = () => resolve(captured);
        tx.onabort = () => reject(tx.error ?? new Error('The current library could not be read.'));
      });
      if (previewRevision !== undefined && expectedRevision !== previewRevision) throw new BackupConflictError('Your library changed since the restore preview. Preview the backup again before replacing it.');
      const imported = typeof input === 'string' ? parseBackup(input) : await parseBackupFile(input, signal);
      if (signal?.aborted) throw new Error('Backup operation canceled. Your library was not replaced.');
      try {
        const db = await openDatabase();
        const restored = await new Promise<LibraryState>((resolve, reject) => {
          const tx = db.transaction('library', 'readwrite');
          const table = tx.objectStore('library');
          const request = table.get('current');
          let result: LibraryState;
          let failure: unknown;
          const cancel = () => {
            failure = new Error('Backup operation canceled. Your library was not replaced.');
            try { tx.abort(); } catch { /* The committed transaction is already complete. */ }
          };
          signal?.addEventListener('abort', cancel, { once: true });
          request.onsuccess = () => {
            try {
              const previous = request.result as { revision?: unknown; version?: unknown } | null | undefined;
              const storedRevision = typeof previous?.revision === 'number' && Number.isSafeInteger(previous.revision) && previous.revision >= 0 ? previous.revision : 0;
              if (signal?.aborted) throw new Error('Backup operation canceled. Your library was not replaced.');
              if (storedRevision !== expectedRevision)
                throw new BackupConflictError('Your library changed while this backup was being read. Nothing was replaced. Review the latest library before trying again.');
              result = { ...imported, revision: nextRevision(Math.max(storedRevision, snapshot.state.revision)) };
              table.put(result, 'current');
            } catch (error) { failure = error; tx.abort(); }
          };
          tx.oncomplete = () => { signal?.removeEventListener('abort', cancel); resolve(result); };
          tx.onabort = () => { signal?.removeEventListener('abort', cancel); reject(failure ?? tx.error ?? new Error('The backup could not be restored.')); };
          tx.onerror = () => { failure ??= tx.error; };
        });
        accept(restored, null);
        connectEvents();
        try { channel?.postMessage({ revision: restored.revision }); } catch { /* Focus refresh catches up. */ }
      } catch (error) {
        if (error instanceof BackupConflictError) { await refresh(); throw error; }
        throw report(error);
      }
    },
    refresh,
    dispose: () => {
      disposed = true; channel?.close(); database?.close();
      if (typeof window !== 'undefined') window.removeEventListener('focus', refresh);
      listeners.clear();
    },
  };
}
export const libraryStore = createLibraryStore();

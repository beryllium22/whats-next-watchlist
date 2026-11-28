import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { initialState, reduceLibrary } from './model';
import { validateBackup } from './backup';
import { archiveLines, parseBackupFile, serializeBackup } from './backup-file';
import { createLibraryStore } from './store';
import {
  emptyTracking,
  episodeTiming,
  reduceEpisodeTracking,
  trackingSummary,
  validateTitleTracking,
} from './episode-tracking';
import type { Media } from './types';
const now = '2026-11-01T12:00:00.000Z';
const media: Media = {
  id: 'tvmaze:1',
  provider: 'tvmaze',
  providerId: '1',
  kind: 'tv',
  title: 'Show',
  description: '',
  genres: [],
  totalEpisodes: 20,
  airingStatus: 'Running',
};
const ep = {
  id: 'tvmaze:episode:10',
  season: 1,
  number: 1,
  title: 'A spoiler',
  airdate: '2026-10-30',
  airstamp: '2026-10-30T18:00:00Z',
};
function base() {
  return reduceLibrary(initialState(), { type: 'addMedia', media }, now);
}
function cached() {
  return reduceEpisodeTracking(
    base(),
    { type: 'cache', mediaId: media.id, sourceId: media.id, episodes: [ep] },
    now,
  );
}
describe('episode ledger and session safety', () => {
  it('migrates old count, completion, bookmark and history verbatim without inventing episode marks', () => {
    const state = reduceLibrary(
      base(),
      {
        type: 'setProgress',
        mediaId: media.id,
        patch: {
          status: 'completed',
          episodesWatched: 20,
          season: 2,
          episode: 7,
          positionMinutes: 12,
        },
      },
      now,
    );
    const { episodeTracking: _tracking, savedFilters: _filters, ...old } = state;
    const migrated = validateBackup({ ...old, version: 1 });
    expect(migrated.version).toBe(2);
    expect(migrated.progress).toEqual(state.progress);
    expect(migrated.history).toEqual(state.history);
    expect(migrated.episodeTracking).toEqual({});
  });
  it('preserves legacy count while marking, skipping and removing checklist marks', () => {
    const state = cached();
    const marked = reduceEpisodeTracking(
      state,
      { type: 'mark', mediaId: media.id, sessionId: 'original', episode: ep, status: 'watched' },
      now,
    );
    expect(marked.progress).toEqual(state.progress);
    expect(marked.history).toEqual(state.history);
    const skipped = reduceEpisodeTracking(
      marked,
      { type: 'mark', mediaId: media.id, sessionId: 'original', episode: ep, status: 'skipped' },
      now,
    );
    expect(skipped.episodeTracking![media.id].sessions[0].marks[ep.id].status).toBe('skipped');
    const undone = reduceEpisodeTracking(
      skipped,
      { type: 'mark', mediaId: media.id, sessionId: 'original', episode: ep, status: 'unmarked' },
      now,
    );
    expect(undone.episodeTracking![media.id].sessions[0].marks).toEqual({});
  });
  it('separate rewatch and finish never reset the original watch history or marks', () => {
    let state = reduceEpisodeTracking(
      cached(),
      { type: 'mark', mediaId: media.id, sessionId: 'original', episode: ep, status: 'watched' },
      now,
    );
    const original = structuredClone(state);
    state = reduceEpisodeTracking(
      state,
      { type: 'startRewatch', mediaId: media.id, name: 'Again' },
      now,
    );
    const session = state.episodeTracking![media.id].activeSessionId;
    state = reduceEpisodeTracking(
      state,
      { type: 'sessionCount', mediaId: media.id, sessionId: session, count: 4 },
      now,
    );
    state = reduceEpisodeTracking(
      state,
      { type: 'finishSession', mediaId: media.id, sessionId: session, finished: true },
      now,
    );
    expect(state.progress).toEqual(original.progress);
    expect(state.history).toEqual(original.history);
    expect(state.episodeTracking![media.id].sessions[0]).toEqual(
      original.episodeTracking![media.id].sessions[0],
    );
    expect(state.episodeTracking![media.id].sessions[1]).toMatchObject({
      manualCount: 4,
      finishedAt: now,
    });
  });
  it('keeps provider-removed marked episodes and rejects unrelated source cache or unknown provider marks', () => {
    let state = reduceEpisodeTracking(
      cached(),
      { type: 'mark', mediaId: media.id, sessionId: 'original', episode: ep, status: 'watched' },
      now,
    );
    state = reduceEpisodeTracking(
      state,
      { type: 'cache', mediaId: media.id, sourceId: media.id, episodes: [] },
      now,
    );
    expect(state.episodeTracking![media.id].sessions[0].marks[ep.id].episode).toEqual(ep);
    expect(() =>
      reduceEpisodeTracking(
        state,
        { type: 'cache', mediaId: media.id, sourceId: 'tvmaze:99', episodes: [ep] },
        now,
      ),
    ).toThrow(/source/);
    expect(() =>
      reduceEpisodeTracking(
        state,
        {
          type: 'mark',
          mediaId: media.id,
          sessionId: 'original',
          episode: { ...ep, id: 'tvmaze:episode:999' },
          status: 'watched',
        },
        now,
      ),
    ).toThrow(/unknown/);
  });
  it('does not turn TBA or today without air time into aired', () => {
    const epoch = Date.parse(now);
    expect(episodeTiming({ ...ep, airdate: undefined, airstamp: undefined }, epoch)).toBe(
      'unknown',
    );
    expect(episodeTiming({ ...ep, airdate: '2026-11-01', airstamp: undefined }, epoch)).toBe(
      'unknown',
    );
    expect(episodeTiming({ ...ep, airdate: '2026-11-02', airstamp: undefined }, epoch)).toBe(
      'upcoming',
    );
    expect(episodeTiming(ep, epoch)).toBe('aired');
  });
  it('caught up describes only known aired episodes, not completed', () => {
    const state = reduceEpisodeTracking(
      cached(),
      { type: 'mark', mediaId: media.id, sessionId: 'original', episode: ep, status: 'watched' },
      now,
    );
    const tracking = state.episodeTracking![media.id];
    expect(trackingSummary(tracking, tracking.sessions[0], media, Date.parse(now))).toMatch(
      /Caught up/,
    );
    expect(state.progress[media.id].status).toBe('planned');
  });
  it('merges canonical identities without discarding two original viewing ledgers', () => {
    let state = cached();
    const other: Media = { ...media, id: 'tmdb:tv:1', provider: 'tmdb' };
    state = reduceLibrary(state, { type: 'addMedia', media: other }, now);
    state = reduceEpisodeTracking(
      state,
      { type: 'startRewatch', mediaId: other.id, name: 'Other' },
      now,
    );
    state = reduceLibrary(state, { type: 'mergeMedia', keepId: other.id, removeId: media.id }, now);
    expect(Object.keys(state.episodeTracking!)).toEqual([other.id]);
    expect(state.episodeTracking![other.id].sessions).toHaveLength(3);
    expect(state.episodeTracking![other.id].sourceId).toBe(media.id);
    expect(validateBackup(state)).toEqual(state);
  });
  it('round-trips v2 JSON and streaming archive with episode cache/marks/rewatches', async () => {
    let state = reduceEpisodeTracking(
      cached(),
      { type: 'mark', mediaId: media.id, sessionId: 'original', episode: ep, status: 'watched' },
      now,
    );
    state = reduceEpisodeTracking(
      state,
      { type: 'startRewatch', mediaId: media.id, name: 'Again' },
      now,
    );
    expect(validateBackup(JSON.parse(serializeBackup(state)))).toEqual(state);
    expect(await parseBackupFile(new Blob([...archiveLines(state)]))).toEqual(state);
  });
  it('imports actual v1 archive with no v2 counts and rejects v1 with v2 collections', async () => {
    const state = base();
    const records = [...archiveLines(state)].map((line) => JSON.parse(line));
    records[0].version = 1;
    delete records[0].counts.episodeTracking;
    delete records[0].counts.savedFilters;
    expect(
      (await parseBackupFile(new Blob(records.map((r) => JSON.stringify(r) + '\n')))).version,
    ).toBe(2);
    expect(() => validateBackup({ ...state, version: 1 })).toThrow(/version 1/);
    expect(() => validateBackup({ ...state, version: 3 })).toThrow(/version/);
  });
  it('rejects duplicate entries, invalid dates, prototypes, unknown sessions and revision overflow', () => {
    const tracking = {
      ...emptyTracking(now),
      episodes: [ep, ep],
      sourceId: media.id,
      checkedAt: now,
    };
    expect(() => validateTitleTracking(tracking)).toThrow(/duplicate/);
    expect(() =>
      validateTitleTracking({ ...tracking, episodes: [{ ...ep, airdate: '2026-02-30' }] }),
    ).toThrow(/date/);
    expect(() =>
      reduceEpisodeTracking(
        cached(),
        { type: 'selectSession', mediaId: media.id, sessionId: 'missing' },
        now,
      ),
    ).toThrow(/session/);
    expect(() =>
      reduceEpisodeTracking(
        { ...cached(), revision: Number.MAX_SAFE_INTEGER },
        { type: 'startRewatch', mediaId: media.id, name: 'Again' },
        now,
      ),
    ).toThrow(/revision limit/);
  });
  it('rejects an oversized merged ledger before commit, retaining both reloadable titles', async () => {
    let state = cached();
    const other: Media = { ...media, id: 'tmdb:tv:2', provider: 'tmdb', providerId: '2' };
    state = reduceLibrary(state, { type: 'addMedia', media: other }, now);
    const tracking = emptyTracking(now);
    for (let i = 1; i <= 2501; i++) {
      const episode = { id: `manual:1:${i}`, season: 1, number: i, title: '' };
      tracking.sessions[0].marks[episode.id] = { episode, status: 'watched', updatedAt: now };
    }
    state.episodeTracking = { [media.id]: tracking, [other.id]: structuredClone(tracking) };
    const store = createLibraryStore({
      indexedDB: new IDBFactory(),
      dbName: 'merge-limit',
      broadcast: false,
    });
    await store.load();
    await store.importBackup(serializeBackup(state));
    await expect(
      store.dispatch({ type: 'mergeMedia', keepId: media.id, removeId: other.id }),
    ).rejects.toThrow(/too many marks/);
    await store.refresh();
    expect(Object.keys(store.getSnapshot().state.media)).toHaveLength(2);
    expect(validateBackup(store.getSnapshot().state).episodeTracking).toEqual(
      state.episodeTracking,
    );
    store.dispose();
  });
  it('persists a schema migration atomically and exports its exact revision', async () => {
    const indexedDB = new IDBFactory();
    const original = base();
    const { episodeTracking: _tracking, savedFilters: _filters, ...old } = original;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('old-schema', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('library');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('library', 'readwrite');
        tx.objectStore('library').put({ ...old, version: 1 }, 'current');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
    const store = createLibraryStore({ indexedDB, dbName: 'old-schema', broadcast: false });
    await store.load();
    expect(store.getSnapshot().state.version).toBe(2);
    await store.dispatch({ type: 'updateSettings', patch: { soundEnabled: true } });
    const file = await store.exportBackupFile();
    expect(file.revision).toBe(original.revision + 1);
    expect((await parseBackupFile(file.blob)).progress).toEqual(original.progress);
    store.dispose();
    const again = createLibraryStore({ indexedDB, dbName: 'old-schema', broadcast: false });
    await again.load();
    expect(again.getSnapshot().state.version).toBe(2);
    again.dispose();
  });
  it('atomically rejects stale episode and backup-preview changes across windows', async () => {
    const db = new IDBFactory();
    const a = createLibraryStore({ indexedDB: db, dbName: 'episodes', broadcast: false });
    const b = createLibraryStore({ indexedDB: db, dbName: 'episodes', broadcast: false });
    await a.load();
    await a.dispatch({ type: 'addMedia', media });
    await b.load();
    const oldRevision = a.getSnapshot().state.revision;
    const backup = a.exportBackup();
    await b.dispatch({
      type: 'episodeTracking',
      action: { type: 'startRewatch', mediaId: media.id, name: 'Second window' },
      expectedRevision: oldRevision,
    });
    await expect(
      a.dispatch({
        type: 'episodeTracking',
        action: { type: 'startRewatch', mediaId: media.id, name: 'Stale' },
        expectedRevision: oldRevision,
      }),
    ).rejects.toThrow(/changed/);
    await expect(a.importBackup(backup, undefined, oldRevision)).rejects.toThrow(/preview/);
    await a.refresh();
    expect(a.getSnapshot().state.episodeTracking![media.id].sessions).toHaveLength(2);
    a.dispose();
    b.dispose();
  });
});

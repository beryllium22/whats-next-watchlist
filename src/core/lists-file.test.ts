import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { initialState, reduceLibrary } from './model';
import { validateBackup } from './backup';
import { createLibraryStore } from './store';
import { createListsFile, parseListsFile, mergeListsFile, validateListsFile, MAX_LISTS_FILE_BYTES } from './lists-file';
import { applyWatchlistImport, previewWatchlistImport } from './watchlist-sharing';
import type { Media } from './types';
const now = '2026-11-02T19:00:00.000Z';
const title = (n: number): Media => ({ id: `tvmaze:${n}`, provider: 'tvmaze', providerId: String(n), kind: 'tv', title: `Story ${n}`, description: '', genres: [] });
const seed = () => reduceLibrary(initialState(), { type: 'addMedia', media: title(1), playlistId: 'watch-later' }, now);
const document = async () => parseListsFile(createListsFile(seed(), now));
describe('portable list files', () => {
  it('exports only listed title metadata and list order, never private progress or history', async () => {
    let state = reduceLibrary(seed(), { type: 'setProgress', mediaId: title(1).id, patch: { notes: 'private note', episodesWatched: 3 } }, now);
    state = reduceLibrary(state, { type: 'addMedia', media: title(2) }, now);
    const file = createListsFile(state, now); const text = await file.text(); const doc = await parseListsFile(file);
    expect(doc.titles.map(t => t.id)).toEqual(['tvmaze:1']);
    expect(doc.lists).toEqual(state.playlists);
    expect(text).not.toContain('private note'); expect(Object.keys(doc)).toEqual(['format', 'version', 'exportedAt', 'titles', 'lists']);
    const merged = mergeListsFile(initialState(), doc, now).state;
    expect(merged.progress['tvmaze:1'].status).toBe('planned'); expect(merged.history).toEqual([]);
    expect(validateBackup(merged)).toEqual(merged);
  });
  it('exports lists from a long-history library without serializing or discarding that history', async () => {
    const state = seed(); const progress = { ...state.progress['tvmaze:1'], notes: 'n'.repeat(20_000) };
    state.progress['tvmaze:1'] = progress;
    state.history = Array.from({ length: 7_001 }, (_, i) => ({ id: `event-${i}`, mediaId: 'tvmaze:1', timestamp: now, type: 'progress' as const, progress }));
    const history = state.history; const file = createListsFile(state, now);
    expect(file.size).toBeLessThan(2_000); expect((await parseListsFile(file)).titles).toHaveLength(1);
    expect(state.history).toBe(history); expect(state.history).toHaveLength(7_001); expect(state.progress['tvmaze:1'].notes).toHaveLength(20_000);
  });
  it('preserves existing history/progress/settings/metadata and appends missing members idempotently', async () => {
    let state = reduceLibrary(seed(), { type: 'setProgress', mediaId: 'tvmaze:1', patch: { episodesWatched: 4, notes: 'keep' } }, now);
    state.playlists[0].name = 'My renamed list';
    const doc = await document(); doc.titles.push(title(2)); doc.lists[0].mediaIds.push('tvmaze:2');
    const { state: merged, preview } = mergeListsFile(state, doc, now);
    expect(preview).toEqual({ newTitles: 1, newLists: 0, changedLists: 1, memberships: 1 });
    expect(merged.history).toBe(state.history); expect(merged.settings).toBe(state.settings);
    expect(merged.progress['tvmaze:1']).toBe(state.progress['tvmaze:1']); expect(merged.media['tvmaze:1']).toBe(state.media['tvmaze:1']);
    expect(merged.playlists[0].name).toBe('My renamed list'); expect(merged.playlists[0].mediaIds).toEqual(['tvmaze:1', 'tvmaze:2']);
    expect(mergeListsFile(merged, doc).state).toBe(merged); expect(validateBackup(merged)).toEqual(merged);
  });
  it('keeps different list IDs with same name distinct and repeats without another suffix', async () => {
    const doc = await document(); doc.lists[0].id = 'other';
    const merged = mergeListsFile(seed(), doc, now).state;
    expect(merged.playlists[1].name).toBe('Watch later (imported 2)');
    expect(mergeListsFile(merged, doc).state).toBe(merged);
  });
  it('canonicalizes cross-provider IMDb identities within a file without joining unrelated known IDs', async () => {
    const doc = await document(); doc.titles[0].externalIds = { imdb: 'tt1234567' };
    const other: Media = { ...doc.titles[0], id: 'tmdb:tv:2', provider: 'tmdb', providerId: '2' };
    doc.titles.push(other); doc.lists[0].mediaIds.push(other.id);
    const merged = mergeListsFile(initialState(), doc, now).state;
    expect(Object.keys(merged.media)).toEqual(['tvmaze:1']); expect(merged.aliases[other.id]).toBe('tvmaze:1');
    expect(merged.playlists[0].mediaIds).toEqual(['tvmaze:1']); expect(validateBackup(merged)).toEqual(merged);
    const state = reduceLibrary(seed(), { type: 'addMedia', media: { ...other, externalIds: undefined } }, now);
    const distinct = mergeListsFile(state, doc, now).state;
    expect(distinct.playlists[0].mediaIds).toEqual(['tvmaze:1', other.id]); expect(distinct.aliases[other.id]).toBeUndefined();
  });
  it('rejects unsafe URLs, repeated IDs, dangling or duplicate memberships, unsupported payloads and oversized input', async () => {
    const doc = await document();
    for (const bad of [ { ...doc, titles: [...doc.titles, doc.titles[0]] }, { ...doc, lists: [...doc.lists, doc.lists[0]] }, { ...doc, titles: [{ ...doc.titles[0], poster: 'javascript:alert(1)' }] }, { ...doc, lists: [{ ...doc.lists[0], mediaIds: ['missing'] }] }, { ...doc, lists: [{ ...doc.lists[0], mediaIds: ['tvmaze:1', 'tvmaze:1'] }] }, { ...doc, history: [] }, { ...doc, exportedAt: 'x'.repeat(100) } ]) expect(() => validateListsFile(bad)).toThrow();
    await expect(parseListsFile(new Blob([new Uint8Array(MAX_LISTS_FILE_BYTES + 1)]))).rejects.toThrow(/32 MiB/);
    expect((await parseListsFile(createListsFile(initialState(), now))).titles).toEqual([]);
  });
  it('uses the same title identities in Settings imports and scoped watchlist imports', async () => {
    const indexedDB = new IDBFactory();
    const store = createLibraryStore({ indexedDB, dbName: 'lists-identity', broadcast: false });
    try {
      await store.load();
      const local = { ...title(1), externalIds: { imdb: 'tt1234567' } };
      const incoming: Media = { ...title(2), id: 'tmdb:tv:2', provider: 'tmdb', providerId: '2', externalIds: local.externalIds };
      await store.dispatch({ type: 'addMedia', media: local, playlistId: 'watch-later' });
      await store.dispatch({ type: 'setProgress', mediaId: local.id, patch: { notes: 'keep', episodesWatched: 4 } });
      const original = store.getSnapshot().state;
      const doc = await document();
      doc.titles.push(incoming);
      doc.lists[0].mediaIds.push(incoming.id);
      const plan = previewWatchlistImport(original, doc, undefined, now, () => 'playlist:separate');
      const scoped = applyWatchlistImport(original, plan, now).state;
      await store.importListsFile(doc, original.revision);
      const merged = store.getSnapshot().state;
      expect(merged.playlists[0].mediaIds).toEqual([local.id, incoming.id]);
      expect(merged.playlists[0].mediaIds).toEqual(scoped.playlists.at(-1)?.mediaIds);
      expect(merged.playlists).toHaveLength(original.playlists.length);
      expect(merged.media[incoming.id].externalIds).toBeUndefined();
      expect(merged.progress[local.id]).toEqual(original.progress[local.id]);
      expect(merged.aliases).toEqual(original.aliases);
      await store.importListsFile(doc, merged.revision);
      expect(store.getSnapshot().state.revision).toBe(merged.revision);
    } finally { store.dispose(); }
  });

  it('rejects a stale preview against persisted revision from another window, without changing its data', async () => {
    const indexedDB = new IDBFactory(); const options = { indexedDB, dbName: 'lists-revision', broadcast: false };
    const first = createLibraryStore(options); const second = createLibraryStore(options);
    try {
      await first.load(); await second.load(); const revision = first.getSnapshot().state.revision;
      await second.dispatch({ type: 'addMedia', media: title(2) });
      await expect(first.importListsFile(await document(), revision)).rejects.toThrow(/changed/);
      await second.refresh(); expect(Object.keys(second.getSnapshot().state.media)).toEqual(['tvmaze:2']);
      const before = second.getSnapshot().state.history;
      await second.importListsFile(await document(), second.getSnapshot().state.revision);
      expect(second.getSnapshot().state.history).toEqual(before);
      expect((await parseListsFile(await second.exportListsFile())).titles).toHaveLength(1);
    } finally { first.dispose(); second.dispose(); }
  });
});

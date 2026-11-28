import { validateMedia } from './backup';
import { createListsFile, mergeListsFile, validateListsFile } from './lists-file';
import type { ListsFile, ListsMergePreview } from './lists-file';
import type { LibraryState, Media, Playlist } from './types';

/** Explicit projection: never serialize a whole Media object or user state.
 * URLs are intentionally omitted, including custom URLs and URL query tokens.
 * Imported catalog titles can be refreshed from their provider separately. */
export function shareableTitle(value: Media): Media {
  const title: Media = { id: value.id, provider: value.provider, providerId: value.providerId,
    kind: value.kind, title: value.title, description: '', genres: [...value.genres] };
  const optional = ['year', 'showType', 'rating', 'ratingCount', 'totalEpisodes', 'totalSeasons',
    'runtimeMinutes', 'airingStatus'] as const;
  for (const key of optional) if (value[key] !== undefined) Object.assign(title, { [key]: value[key] });
  return validateMedia(title);
}

export function createWatchlistFile(state: LibraryState, playlistId: string, now = new Date().toISOString()): Blob {
  const selected = state.playlists.find(list => list.id === playlistId);
  if (!selected) throw new Error('This watchlist no longer exists. Nothing was exported.');
  const mediaIds = [...new Set(selected.mediaIds)];
  const list: Playlist = { id: selected.id, name: selected.name, description: '',
    color: selected.color, mediaIds, createdAt: now, updatedAt: now };
  const media: Record<string, Media> = {};
  for (const id of mediaIds) {
    if (!Object.hasOwn(state.media, id)) throw new Error('This watchlist contains a missing title. Nothing was exported.');
    media[id] = shareableTitle(state.media[id]);
  }
  return createListsFile({ ...state, media, playlists: [list] }, now);
}

export type WatchlistImportTarget = { mode: 'new' } | { mode: 'append'; playlistId: string };
export interface WatchlistImportPlan {
  expectedRevision: number;
  document: ListsFile;
  target: WatchlistImportTarget;
  preview: ListsMergePreview;
  listNames: string[];
  titleNames: string[];
}

/** Pure preview. Fresh local IDs avoid merging sender list IDs (notably watch-later).
 * Retains the v1 format and old Settings APIs unchanged. */
export function previewWatchlistImport(state: LibraryState, input: ListsFile,
  target: WatchlistImportTarget = { mode: 'new' }, now = new Date().toISOString(),
  makeId = () => `playlist:${crypto.randomUUID()}`): WatchlistImportPlan {
  const parsed = validateListsFile(input);
  if (!parsed.lists.length) throw new Error('This file contains no watchlists.');
  const ids = new Set(state.playlists.map(list => list.id));
  let lists: Playlist[];
  if (target.mode === 'append') {
    const existing = state.playlists.find(list => list.id === target.playlistId);
    if (!existing) throw new Error('Choose an existing watchlist to append to.');
    lists = [{ ...existing, mediaIds: [...new Set(parsed.lists.flatMap(list => list.mediaIds))], updatedAt: now }];
  } else {
    lists = parsed.lists.map(list => {
      const id = makeId();
      if (ids.has(id)) throw new Error('Could not create a unique watchlist ID. Please try again.');
      ids.add(id);
      return { ...list, id, createdAt: now, updatedAt: now };
    });
  }
  const document = validateListsFile({ ...parsed, titles: parsed.titles.map(shareableTitle), lists });
  const result = mergeListsFile(state, document, now, 'shared');
  const incomingIds = new Set(document.lists.map(list => list.id));
  return { expectedRevision: state.revision, document, target: { ...target }, preview: result.preview,
    listNames: result.state.playlists.filter(list => incomingIds.has(list.id)).map(list => list.name),
    titleNames: document.lists.flatMap(list => [...new Set(list.mediaIds.map(id => result.resolvedTitleIds.get(id)!))]
      .map(id => result.state.media[id].title)) };
}

/** Apply only after preview confirmation. A stale preview must be regenerated. */
export function applyWatchlistImport(state: LibraryState, plan: WatchlistImportPlan, now = new Date().toISOString()) {
  if (state.revision !== plan.expectedRevision) throw new Error('Your library changed. Review a fresh import preview before importing.');
  if (plan.target.mode === 'append') {
    const targetId = plan.target.playlistId;
    if (!state.playlists.some(list => list.id === targetId)) throw new Error('The selected watchlist no longer exists.');
  } else if (plan.document.lists.some(list => state.playlists.some(existing => existing.id === list.id))) {
    throw new Error('A watchlist ID changed. Review a fresh import preview before importing.');
  }
  return mergeListsFile(state, plan.document, now, 'shared');
}

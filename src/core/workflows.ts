import { validateProgress } from './backup';
import { getProgress, reduceLibrary, resolveMediaId } from './model';
import { lowerInvariant } from './text';
import type { LibraryState, Media, WatchProgress } from './types';
import { watchDestination } from '../../electron/watch-url.mjs';

export const MAX_SELECTION = 200;
export type PlaylistDestination = { playlistId: string } | { name: string; id: string };
export interface ProgressUndo {
  mediaId: string;
  title: string;
  expectedRevision: number;
  before: WatchProgress;
}

/** All changes are composed before the store writes one transaction. Nothing saves on failure. */
export function addSelection(
  state: LibraryState,
  items: readonly Media[],
  destination: PlaylistDestination,
  now = new Date().toISOString(),
): LibraryState {
  if (!Array.isArray(items) || !items.length || items.length > MAX_SELECTION)
    throw new Error(`Choose between 1 and ${MAX_SELECTION} titles.`);
  let next = state;
  const playlistId = 'playlistId' in destination ? destination.playlistId : destination.id;
  if ('name' in destination)
    next = reduceLibrary(next, { type: 'createPlaylist', id: playlistId, name: destination.name }, now);
  if (!next.playlists.some((list) => list.id === playlistId))
    throw new Error('That playlist no longer exists. Choose another playlist.');
  for (const media of items)
    next = reduceLibrary(next, { type: 'addMedia', media, playlistId }, now);
  // Internal reducer steps do not each represent an externally observable transaction.
  return next === state ? state : { ...next, revision: state.revision + 1 };
}

export function progressUndoFor(before: LibraryState, after: LibraryState, mediaId: string): ProgressUndo | null {
  const id = resolveMediaId(before, mediaId);
  if (!id || after === before || before.progress[id] === after.progress[id]) return null;
  return { mediaId: id, title: before.media[id].title, expectedRevision: after.revision, before: { ...before.progress[id] } };
}

/** Conservatively reject *any* intervening write, including restore, merge, and another window. */
export function undoProgress(state: LibraryState, receipt: ProgressUndo, now = new Date().toISOString()): LibraryState {
  if (state.revision !== receipt.expectedRevision || !Object.hasOwn(state.media, receipt.mediaId))
    throw new Error('Your library has changed since that edit. Open the title to adjust its latest progress.');
  if (state.history.length >= 100_000) throw new Error('The history is full. Export a backup before making more changes.');
  const progress = validateProgress({ ...receipt.before, updatedAt: now });
  return {
    ...state,
    revision: state.revision + 1,
    progress: { ...state.progress, [receipt.mediaId]: progress },
    history: [...state.history, { id: `event:${crypto.randomUUID()}`, mediaId: receipt.mediaId, timestamp: now, type: 'progress', progress: { ...progress } }],
  };
}

/** Read the counter inside the write transaction, not from a potentially stale UI render. */
export function incrementEpisode(state: LibraryState, mediaId: string): LibraryState {
  const id = resolveMediaId(state, mediaId);
  if (!id) throw new Error('That title is no longer in your library.');
  if (state.media[id].kind === 'movie') throw new Error('Use Edit progress to update a movie.');
  const current = getProgress(state, id);
  if (current.status === 'completed') throw new Error('This title is already complete. Edit progress to start watching again.');
  return reduceLibrary(state, { type: 'setProgress', mediaId: id, patch: { episodesWatched: current.episodesWatched + 1, status: 'watching' } });
}

export function continueWatching(state: LibraryState, query = ''): Media[] {
  const search = lowerInvariant(query.trim());
  return Object.values(state.media)
    .filter((media) => getProgress(state, media.id).status === 'watching' && (!search || lowerInvariant(media.title).includes(search)))
    .sort((a, b) => getProgress(state, b.id).updatedAt.localeCompare(getProgress(state, a.id).updatedAt) || a.title.localeCompare(b.title));
}

/** A bookmark is not a promise of an available stream or a player resume position. */
export function bookmarkText(media: Media, progress: WatchProgress): string {
  const time = progress.positionMinutes > 0 ? `Paused at ${progress.positionMinutes} min` : '';
  if (media.kind === 'movie') return time || 'No playback position saved';
  const episode = progress.episode > 0 ? `Saved bookmark: S${progress.season} · E${progress.episode}` : 'No episode bookmark saved';
  return time ? `${episode} · ${time}` : episode;
}

export function preferredWatchLink(state: LibraryState, media: Media): { url: string; label: string; origin: string } | null {
  const sites = state.watchSites;
  const site = sites?.sites.find((entry) => entry.id === sites.preferredSiteId);
  if (!sites || !site) return null;
  const id = resolveMediaId(state, media) ?? media.id;
  const direct = sites.links.find((link) => link.mediaId === id && link.siteId === site.id)?.url;
  try {
    const url = watchDestination(site, media.title, direct);
    // Defense in depth even when callers pass unvalidated data.
    if (new URL(url).origin !== new URL(site.url).origin) return null;
    return { url, origin: new URL(url).origin, label: `${direct ? 'Open title on' : site.searchUrl ? 'Search' : 'Open'} ${site.name}` };
  } catch {
    return null;
  }
}

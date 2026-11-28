import { getProgress, reduceLibrary, resolveMediaId } from './model';
import { validateMedia } from './backup';
import type { LibraryState, Media, WatchProgress } from './types';

export interface ProgressVersion {
  progress: WatchProgress;
  token: string;
}

/** Include the journal identity, not just a timestamp: two edits can share a millisecond. */
export function progressVersion(state: LibraryState, media: Media): ProgressVersion {
  const id = resolveMediaId(state, media);
  const progress = getProgress(state, id ?? media.id);
  let event: string | undefined;
  if (id) {
    for (let index = state.history.length - 1; index >= 0; index--) {
      if (state.history[index].mediaId === id) { event = state.history[index].id; break; }
    }
  }
  const token = JSON.stringify([
    id ?? `unsaved:${media.id}`, event ?? null,
    progress.status, progress.episodesWatched, progress.season, progress.episode,
    progress.positionMinutes, progress.notes, progress.userRating,
    progress.updatedAt, progress.completedAt,
  ]);
  return { progress: { ...progress }, token };
}

export const editableProgressFields = ['status', 'episodesWatched', 'season', 'episode', 'positionMinutes', 'notes', 'userRating'] as const;
type EditableProgressField = typeof editableProgressFields[number];

/** Keep explicit edits, including acknowledged overlaps, without replacing untouched fields. */
export function rebaseProgressDraft(baseline: WatchProgress, draft: WatchProgress, latest: WatchProgress,
  changed: ReadonlySet<EditableProgressField> = new Set(editableProgressFields.filter(key => draft[key] !== baseline[key]))): WatchProgress {
  const changes = Object.fromEntries(editableProgressFields.filter(key => changed.has(key)).map(key => [key, draft[key]]));
  return { ...latest, ...changes };
}

export class ProgressConflictError extends Error {
  constructor(public readonly latest: ProgressVersion) {
    super('This title changed since you opened it. Review the saved progress before saving your edits.');
    this.name = 'ProgressConflictError';
  }
}

/** A failed first save must not leave an unwanted title, list membership, or history entry. */
export function saveTitleProgress(
  state: LibraryState,
  candidate: Media,
  patch: Partial<WatchProgress>,
  expectedToken: string,
  now = new Date().toISOString(),
): LibraryState {
  const media = validateMedia(candidate);
  const latest = progressVersion(state, media);
  if (latest.token !== expectedToken) throw new ProgressConflictError(latest);
  const existing = resolveMediaId(state, media);
  let next = reduceLibrary(state, {
    type: 'addMedia', media,
    ...(!existing && state.playlists.some((list) => list.id === 'watch-later')
      ? { playlistId: 'watch-later' } : {}),
  }, now);
  const id = resolveMediaId(next, media);
  if (!id) throw new Error('The selected title could not be saved.');
  next = reduceLibrary(next, { type: 'setProgress', mediaId: id, patch }, now);
  return next === state ? state : { ...next, revision: state.revision + 1 };
}

export function nextRevision(current: number): number {
  if (!Number.isSafeInteger(current) || current < 0 || current >= Number.MAX_SAFE_INTEGER)
    throw new Error('The library revision limit was reached. Export a backup and restore it in a fresh app profile.');
  return current + 1;
}

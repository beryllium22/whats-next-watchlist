import { categoryKey, categoryLabel, matchesCategories, mediaCategories, selectedCategories, type CategoryMatch } from './catalog-genres';
import type { LibraryState, Media, MediaKind, WatchStatus } from './types';
import { getProgress, reduceLibrary, resolveMediaId } from './model';
import { lowerInvariant } from './text';
import { validateProgress } from './backup';
import { nextRevision } from './progress-edit';

export interface SmartFilterCriteria {
  query: string;
  status: 'all' | WatchStatus;
  kind: 'all' | MediaKind;
  genre: string;
  categories?: string[];
  categoryMatch?: CategoryMatch;
  maxRuntimeMinutes: number | null;
  minYear: number | null;
  maxYear: number | null;
  minUserRating: number | null;
  sort: 'recent' | 'title' | 'rating' | 'progress' | 'manual';
}
export interface SavedSmartFilter {
  id: string;
  name: string;
  criteria: SmartFilterCriteria;
}
export const defaultSmartCriteria = (): SmartFilterCriteria => ({
  query: '',
  status: 'all',
  kind: 'all',
  genre: '',
  maxRuntimeMinutes: null,
  minYear: null,
  maxYear: null,
  minUserRating: null,
  sort: 'recent',
});
const statuses = ['planned', 'watching', 'completed', 'on_hold', 'dropped'];
const safeId = (id: unknown): id is string =>
  typeof id === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,199}$/.test(id) &&
  !['constructor', 'prototype', '__proto__'].includes(id);
function record(value: unknown): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw new Error('Invalid saved filter.');
  return value as Record<string, unknown>;
}
export function validateSmartCriteria(input: unknown): SmartFilterCriteria {
  const v = record(input);
  const keys = Object.keys(defaultSmartCriteria());
  const optionalKeys = ['categories', 'categoryMatch'];
  if (Object.keys(v).some((k) => !keys.includes(k) && !optionalKeys.includes(k)) || keys.some((k) => !Object.hasOwn(v, k)))
    throw new Error('Invalid saved filter fields.');
  if (
    typeof v.query !== 'string' ||
    v.query.length > 200 ||
    typeof v.genre !== 'string' ||
    v.genre.length > (v.genre.startsWith('type:') ? 105 : 100) ||
    !['all', ...statuses].includes(v.status as string) ||
    !['all', 'tv', 'anime', 'movie', 'custom'].includes(v.kind as string) ||
    !['recent', 'title', 'rating', 'progress', 'manual'].includes(v.sort as string)
  )
    throw new Error('Invalid saved filter choices.');
  // Bound untrusted backup input, not normal UI selection (there is no ten-item cap).
  if (Object.hasOwn(v, 'categories') && (!Array.isArray(v.categories) || v.categories.length > 1000 ||
    Array.from(v.categories).some(category => typeof category !== 'string' || !category.trim() || (category.startsWith('type:') && !category.slice(5).trim()) ||
      category.length > (category.startsWith('type:') ? 105 : 100))))
    throw new Error('Invalid saved filter categories.');
  if (Object.hasOwn(v, 'categoryMatch') && !['any', 'all'].includes(v.categoryMatch as string))
    throw new Error('Invalid saved filter category matching.');
  for (const [key, min, max] of [
    ['maxRuntimeMinutes', 1, 10000],
    ['minYear', 1800, 3000],
    ['maxYear', 1800, 3000],
    ['minUserRating', 0, 10],
  ] as const) {
    const n = v[key];
    if (
      n !== null &&
      (typeof n !== 'number' ||
        !Number.isFinite(n) ||
        n < min ||
        n > max ||
        (key !== 'minUserRating' && !Number.isInteger(n)))
    )
      throw new Error('Filter numbers are outside the supported range.');
  }
  if (typeof v.minYear === 'number' && typeof v.maxYear === 'number' && v.minYear > v.maxYear)
    throw new Error('The first year must not be after the last year.');
  return { ...v, ...(Array.isArray(v.categories) ? { categories: [...v.categories] } : {}) } as unknown as SmartFilterCriteria;
}
export function validateSavedFilters(
  input: unknown,
  options: { persisted?: boolean } = {},
): SavedSmartFilter[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 50) throw new Error('Keep up to 50 saved filters.');
  const ids = new Set<string>();
  const names = new Set<string>();
  return input.map((raw) => {
    const v = record(raw);
    if (
      Object.keys(v).some((k) => !['id', 'name', 'criteria'].includes(k)) ||
      !safeId(v.id) ||
      ids.has(v.id) ||
      typeof v.name !== 'string' ||
      !v.name.trim() ||
      v.name.length > 80 ||
      names.has(options.persisted ? v.name.trim() : lowerInvariant(v.name.trim()))
    )
      throw new Error('Saved filters need unique IDs and names of 1–80 characters.');
    ids.add(v.id);
    names.add(options.persisted ? v.name.trim() : lowerInvariant(v.name.trim()));
    return { id: v.id, name: v.name.trim(), criteria: validateSmartCriteria(v.criteria) };
  });
}
export function matchesSmartFilter(
  media: Media,
  state: LibraryState,
  c: SmartFilterCriteria,
): boolean {
  const p = getProgress(state, media.id);
  const q = lowerInvariant(c.query).trim();
  return (
    (!q ||
      lowerInvariant(media.title).includes(q) ||
      mediaCategories(media).some((category) => lowerInvariant(categoryLabel(category)).includes(q))) &&
    (c.status === 'all' || p.status === c.status) &&
    (c.kind === 'all' || media.kind === c.kind) &&
    matchesCategories(media, selectedCategories(c), c.categoryMatch ?? 'any') &&
    (c.maxRuntimeMinutes === null ||
      (media.runtimeMinutes !== undefined &&
        media.runtimeMinutes > 0 &&
        media.runtimeMinutes <= c.maxRuntimeMinutes)) &&
    (c.minYear === null || (media.year !== undefined && media.year >= c.minYear)) &&
    (c.maxYear === null || (media.year !== undefined && media.year <= c.maxYear)) &&
    (c.minUserRating === null || (p.userRating !== null && p.userRating >= c.minUserRating))
  );
}
export interface PickPreferences {
  kind: 'all' | MediaKind;
  genre: string;
  categories?: string[];
  categoryMatch?: CategoryMatch;
  maxMinutes: number | null;
  includeOnHold: boolean;
}
/** Genres are based on the complete selected source, not the visible filtered page. */
export function pickerGenres(items: readonly Media[], kind: PickPreferences['kind']): string[] {
  const genres = new Map<string, string>();
  for (const item of items) {
    if (kind !== 'all' && item.kind !== kind) continue;
    for (const raw of mediaCategories(item)) {
      const genre = raw.trim();
      if (genre && !genres.has(categoryKey(genre))) genres.set(categoryKey(genre), genre);
    }
  }
  return [...genres.values()].sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b)));
}
export function pickCandidates(
  items: readonly Media[],
  state: LibraryState,
  prefs: PickPreferences,
  lastId?: string,
): Media[] {
  const seen = new Set<string>();
  const canonical = (m: Media) => resolveMediaId(state, m) ?? m.id;
  const choices = items.filter((m) => {
    const id = canonical(m);
    if (seen.has(id)) return false;
    const p = getProgress(state, id);
    const eligible =
      !['completed', 'dropped'].includes(p.status) &&
      (prefs.includeOnHold || p.status !== 'on_hold') &&
      (prefs.kind === 'all' || m.kind === prefs.kind) &&
      matchesCategories(m, selectedCategories(prefs), prefs.categoryMatch ?? 'any') &&
      (prefs.maxMinutes === null ||
        (m.runtimeMinutes !== undefined &&
          m.runtimeMinutes > 0 &&
          m.runtimeMinutes <= prefs.maxMinutes));
    if (eligible) seen.add(id);
    return eligible;
  });
  const previousItem = items.find((m) => m.id === lastId);
  const previous = previousItem
    ? canonical(previousItem)
    : lastId
      ? (resolveMediaId(state, lastId) ?? lastId)
      : undefined;
  return choices.length > 1 && previous
    ? choices.filter((m) => canonical(m) !== previous)
    : choices;
}
export type OrganizationAction =
  | { type: 'saveFilter'; filter: SavedSmartFilter }
  | { type: 'deleteFilter'; id: string }
  | { type: 'bulkStatus'; mediaIds: string[]; status: WatchStatus; expectedRevision: number }
  | { type: 'bulkRemove'; mediaIds: string[]; playlistId: string; expectedRevision: number };
export interface OrganizationUndo {
  before: LibraryState;
  expectedRevision: number;
  label: string;
}
export function reduceOrganization(
  state: LibraryState,
  action: OrganizationAction,
  now = new Date().toISOString(),
): LibraryState {
  if (action.type === 'saveFilter') {
    const filter = validateSavedFilters([action.filter])[0];
    const existing = (state.savedFilters ?? []).find((f) => f.id === filter.id);
    // Old versions used the OS locale for names. Preserve previously valid case
    // collisions verbatim, but do not create new ones or prevent criteria edits.
    if (
      existing?.name !== filter.name &&
      (state.savedFilters ?? []).some(
        (f) => f.id !== filter.id && lowerInvariant(f.name) === lowerInvariant(filter.name),
      )
    )
      throw new Error('A saved filter with that name already exists. Choose a different name.');
    const savedFilters = validateSavedFilters(
      [...(state.savedFilters ?? []).filter((f) => f.id !== filter.id), filter],
      { persisted: true },
    );
    return { ...state, savedFilters, revision: nextRevision(state.revision) };
  }
  if (action.type === 'deleteFilter') {
    const savedFilters = (state.savedFilters ?? []).filter((f) => f.id !== action.id);
    return savedFilters.length === (state.savedFilters ?? []).length
      ? state
      : { ...state, savedFilters, revision: nextRevision(state.revision) };
  }
  if (state.revision !== action.expectedRevision)
    throw new Error('Your library changed. Close this preview and review the selection again.');
  if (
    !Array.isArray(action.mediaIds) ||
    !action.mediaIds.length ||
    action.mediaIds.length > 200 ||
    action.mediaIds.some((id) => !safeId(id))
  )
    throw new Error('Select 1–200 saved titles.');
  const ids = [...new Set(action.mediaIds.map((id) => resolveMediaId(state, id)))];
  if (ids.some((id) => !id)) throw new Error('A selected title is no longer in your library.');
  if (action.type === 'bulkStatus' && !statuses.includes(action.status))
    throw new Error('Choose a valid watch status.');
  if (action.type === 'bulkRemove' && !state.playlists.some((p) => p.id === action.playlistId))
    throw new Error('That playlist no longer exists.');
  let next = state;
  for (const id of ids as string[])
    next = reduceLibrary(
      next,
      action.type === 'bulkStatus'
        ? { type: 'setProgress', mediaId: id, patch: { status: action.status } }
        : { type: 'removeFromPlaylist', mediaId: id, playlistId: action.playlistId },
      now,
    );
  return next === state ? state : { ...next, revision: nextRevision(state.revision) };
}
export function undoOrganization(
  state: LibraryState,
  receipt: OrganizationUndo,
  now = new Date().toISOString(),
): LibraryState {
  if (state.revision !== receipt.expectedRevision)
    throw new Error('Your library changed after this action. Undo is no longer available.');
  const progress = { ...state.progress };
  const corrections = [];
  for (const [id, before] of Object.entries(receipt.before.progress)) {
    if (!Object.hasOwn(state.media, id)) throw new Error('A title is no longer in your library.');
    if (JSON.stringify(before) === JSON.stringify(state.progress[id])) continue;
    const restored = validateProgress({ ...before, updatedAt: now });
    progress[id] = restored;
    corrections.push({
      id: `event:${crypto.randomUUID()}`,
      mediaId: id,
      timestamp: now,
      type: 'progress' as const,
      progress: { ...restored },
    });
  }
  if (state.history.length + corrections.length > 100_000)
    throw new Error('The history is full. Export a backup before making more changes.');
  // Keep the original action and unlocked milestones, just like single-title Undo.
  return {
    ...state,
    progress,
    history: [...state.history, ...corrections],
    playlists: receipt.before.playlists,
    revision: nextRevision(state.revision),
  };
}

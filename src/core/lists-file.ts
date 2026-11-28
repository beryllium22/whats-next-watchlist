import { assertLibraryCapacity, validateMedia, validatePlaylist } from './backup';
import { createBackupBudget } from './backup-budget';
import { getProgress, resolveMediaId } from './model';
import { lowerInvariant } from './text';
import type { LibraryState, Media, Playlist } from './types';

export const MAX_LISTS_FILE_BYTES = 32 * 1024 * 1024;
export interface ListsFile { format: 'whats-next-lists'; version: 1; exportedAt: string; titles: Media[]; lists: Playlist[] }
const fail = (message: string): never => { throw new Error(`Invalid lists file: ${message}`); };

export function validateListsFile(value: unknown): ListsFile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('expected a lists document.');
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some(key => !['format', 'version', 'exportedAt', 'titles', 'lists'].includes(key)) || raw.format !== 'whats-next-lists' || raw.version !== 1) return fail('unsupported format. Use Import backup for a full library backup.');
  if (typeof raw.exportedAt !== 'string' || raw.exportedAt.length > 40 || !/^\d{4}-\d{2}-\d{2}T/.test(raw.exportedAt) || !Number.isFinite(Date.parse(raw.exportedAt))) return fail('invalid export date.');
  if (!Array.isArray(raw.titles) || raw.titles.length > 20_000 || !Array.isArray(raw.lists) || raw.lists.length > 1_000) return fail('too many titles or lists.');
  createBackupBudget().add(value);
  const ids = new Set<string>();
  const titles = raw.titles.map(value => { const title = validateMedia(value); if (ids.has(title.id)) return fail('duplicate title ID.'); ids.add(title.id); return title; });
  const listIds = new Set<string>();
  const lists = raw.lists.map(value => { const list = validatePlaylist(value, ids); if (listIds.has(list.id)) return fail('duplicate list ID.'); listIds.add(list.id); return list; });
  return { format: 'whats-next-lists', version: 1, exportedAt: raw.exportedAt, titles, lists };
}

/** A portable list document, deliberately not a full library backup. */
export function createListsFile(state: LibraryState, now = new Date().toISOString()): Blob {
  const memberIds = new Set(state.playlists.flatMap(list => list.mediaIds));
  const document = validateListsFile({ format: 'whats-next-lists', version: 1, exportedAt: now,
    titles: [...memberIds].map(id => state.media[id]), lists: state.playlists });
  // Bound the output before accumulating a large whole-file string.
  const parts = ['{"format":"whats-next-lists","version":1,"exportedAt":', JSON.stringify(now), ',"titles":['];
  const encoder = new TextEncoder();
  let bytes = parts.reduce((sum, part) => sum + encoder.encode(part).length, 0);
  const append = (part: string) => { bytes += encoder.encode(part).length; if (bytes > MAX_LISTS_FILE_BYTES) throw new Error('These lists exceed the 32 MiB lists-file limit. Nothing was changed. Use Export backup for the full library.'); parts.push(part); };
  document.titles.forEach((title, index) => append(`${index ? ',' : ''}${JSON.stringify(title)}`));
  append('],"lists":[');
  document.lists.forEach((list, index) => append(`${index ? ',' : ''}${JSON.stringify(list)}`));
  append(']}');
  return new Blob(parts, { type: 'application/json' });
}

export async function parseListsFile(file: Blob): Promise<ListsFile> {
  if (file.size > MAX_LISTS_FILE_BYTES) throw new Error('This lists file exceeds the 32 MiB limit. Your library was not changed.');
  let value: unknown;
  try { value = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); } catch { return fail('not valid JSON.'); }
  return validateListsFile(value);
}

export interface ListsMergePreview { newTitles: number; newLists: number; changedLists: number; memberships: number }
export function mergeListsFile(state: LibraryState, input: ListsFile, now = new Date().toISOString(),
  identity: 'legacy' | 'shared' = 'legacy'): { state: LibraryState; preview: ListsMergePreview; resolvedTitleIds: ReadonlyMap<string, string> } {
  const document = validateListsFile(input);
  const media = { ...state.media }; const progress = { ...state.progress }; const aliases = { ...state.aliases };
  const mapped = new Map<string, string>(); const newExternal = new Map<string, string>();
  const preview: ListsMergePreview = { newTitles: 0, newLists: 0, changedLists: 0, memberships: 0 };
  const referenced = new Set(document.lists.flatMap(list => list.mediaIds));
  for (const title of document.titles) {
    if (!referenced.has(title.id)) continue;
    const externalKey = identity === 'legacy' && title.provider !== 'custom' && title.externalIds?.imdb ? `${title.kind === 'movie' ? 'movie' : 'series'}:${title.externalIds.imdb}` : undefined;
    const existing = resolveMediaId(state, identity === 'shared' ? title.id : title) ?? (externalKey ? newExternal.get(externalKey) : undefined);
    const id = existing ?? title.id; mapped.set(title.id, id);
    if (!existing) {
      // Don't persist unverified cross-provider IDs from shared files: a later
      // catalog lookup could otherwise treat them as authoritative.
      if (identity === 'shared') {
        const { externalIds: _externalIds, ...localTitle } = title;
        media[id] = localTitle;
      } else media[id] = title;
      progress[id] = { ...getProgress(state, id), updatedAt: now };
      preview.newTitles++;
      if (externalKey) newExternal.set(externalKey, id);
    } else if (id !== title.id && !Object.hasOwn(media, title.id)) aliases[title.id] = id;
  }
  const playlists = [...state.playlists];
  const names = new Set(playlists.map(list => lowerInvariant(list.name.trim())));
  for (const incoming of document.lists) {
    const members = [...new Set(incoming.mediaIds.map(id => mapped.get(id)!))];
    const index = playlists.findIndex(list => list.id === incoming.id);
    if (index >= 0) {
      const current = playlists[index]; const existing = new Set(current.mediaIds); const added = members.filter(id => !existing.has(id));
      if (added.length) { playlists[index] = { ...current, mediaIds: [...current.mediaIds, ...added], updatedAt: now }; preview.changedLists++; preview.memberships += added.length; }
    } else {
      let name = incoming.name; let suffix = 2;
      while (names.has(lowerInvariant(name.trim()))) { const ending = ` (imported ${suffix++})`; name = incoming.name.slice(0, 160 - ending.length) + ending; }
      names.add(lowerInvariant(name.trim()));
      playlists.push({ ...incoming, name, mediaIds: members }); preview.newLists++; preview.memberships += members.length;
    }
  }
  if (!preview.newTitles && !preview.newLists && !preview.changedLists && Object.keys(aliases).length === Object.keys(state.aliases).length) return { state, preview, resolvedTitleIds: mapped };
  const next = { ...state, media, progress, aliases, playlists };
  assertLibraryCapacity(next);
  return { state: next, preview, resolvedTitleIds: mapped };
}

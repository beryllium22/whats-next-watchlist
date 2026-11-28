import { validateTitleTracking } from './episode-tracking';
import { validateSavedFilters } from './organization';
import { archiveRecords, createArchiveAdmission, assertArchiveAdmission } from './backup-records';
import { createBackupBudget, BACKUP_BUDGET_ERROR } from './backup-budget';
import { MAX_BACKUP_BYTES, parseBackup, validateBackup, validateId, validateMedia, validateProgress, validatePlaylist, validateHistoryEvent } from './backup';
import { validateWatchSites } from './watch-sites';
import type { LibraryState } from './types';

import { ARCHIVE_FORMAT as FORMAT, ARCHIVE_LIMITS as LIMITS, ARCHIVE_SECTIONS as SECTIONS, MAX_ARCHIVE_BYTES, MAX_RECORD_BYTES } from './archive-format.mjs';
export { MAX_ARCHIVE_BYTES, MAX_RECORD_BYTES } from './archive-format.mjs';
type Section = keyof typeof LIMITS;
const CHUNK_BYTES = 64 * 1024;
const encoder = new TextEncoder();
const size = (text: string) => encoder.encode(text).byteLength;
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const fail = (message: string): never => { throw new Error(`Invalid backup archive: ${message}`); };
const canceled = (signal?: AbortSignal) => { if (signal?.aborted) throw new Error('Backup operation canceled. Your library was not replaced.'); };

export interface BackupFile { blob: Blob; extension: 'json' | 'wnbackup' }

/** Serialize root collections one entry at a time; no individual valid entry exceeds 8 MiB. */
function* jsonParts(state: LibraryState): Generator<string> {
  yield '{';
  let first = true;
  for (const [key, value] of Object.entries(state)) {
    yield `${first ? '' : ','}${JSON.stringify(key)}:`; first = false;
    if (['media', 'progress', 'aliases', 'achievements', 'episodeTracking'].includes(key)) {
      yield '{'; let entryFirst = true;
      for (const [id, record] of Object.entries(value)) {
        yield `${entryFirst ? '' : ','}${JSON.stringify(id)}:${JSON.stringify(record)}`; entryFirst = false;
      }
      yield '}';
    } else if (key === 'playlists' || key === 'history' || key === 'savedFilters') {
      yield '['; let entryFirst = true;
      for (const record of value) { yield `${entryFirst ? '' : ','}${JSON.stringify(record)}`; entryFirst = false; }
      yield ']';
    } else if (key === 'watchSites' && value) {
      // Site links can themselves exceed the legacy whole-file limit.
      yield `{"preferredSiteId":${JSON.stringify(value.preferredSiteId)},"sites":[`;
      yield* value.sites.map((record: unknown, index: number) => `${index ? ',' : ''}${JSON.stringify(record)}`);
      yield '],"links":[';
      for (let i = 0; i < value.links.length; i++) yield `${i ? ',' : ''}${JSON.stringify(value.links[i])}`;
      yield ']}';
    } else yield JSON.stringify(value);
  }
  yield '}';
}

/** Legacy programmatic export remains bounded and can always be parsed by parseBackup. */
export function serializeBackup(state: LibraryState): string {
  createBackupBudget().add(state);
  assertArchiveAdmission(state);
  let bytes = 0;
  const parts: string[] = [];
  for (const part of jsonParts(state)) {
    bytes += size(part);
    if (bytes > MAX_BACKUP_BYTES) throw new Error('This library needs a large-library archive. Use Export backup in Settings to save a .wnbackup file.');
    parts.push(part);
  }
  return parts.join('');
}

export function* archiveLines(state: LibraryState): Generator<string> {
  for (const record of archiveRecords(state)) yield JSON.stringify(record) + '\n';
}

export async function createBackupFile(input: LibraryState, signal?: AbortSignal): Promise<BackupFile> {
  canceled(signal);
  // Check before creating the validated copy, with the same record accounting as import.
  const budget = createBackupBudget();
  let preflightBytes = 0;
  let preflightRecords = 0;
  for (const record of archiveRecords(input)) {
    budget.add(record);
    const bytes = size(JSON.stringify(record)) + 1;
    preflightBytes += bytes;
    if (bytes > MAX_RECORD_BYTES || preflightBytes > MAX_ARCHIVE_BYTES) throw new Error(BACKUP_BUDGET_ERROR);
    if (++preflightRecords % 128 === 0) { await pause(); canceled(signal); }
  }
  canceled(signal);
  const state = validateBackup(input);
  // Prefer compatible compact JSON for normal libraries. Probe without building a giant string.
  let bytes = 0;
  let records = 0;
  for (const part of jsonParts(state)) {
    bytes += size(part);
    if (bytes > MAX_BACKUP_BYTES) break;
    if (++records % 256 === 0) { canceled(signal); await pause(); }
  }
  if (bytes <= MAX_BACKUP_BYTES) {
    canceled(signal);
    return { blob: new Blob([serializeBackup(state)], { type: 'application/json' }), extension: 'json' };
  }
  const outputBudget = createBackupBudget();
  const blobs: Blob[] = [];
  let batch: string[] = [];
  let batchBytes = 0;
  bytes = 0;
  records = 0;
  for (const record of archiveRecords(state)) {
    outputBudget.add(record);
    const line = JSON.stringify(record) + '\n';
    const lineBytes = size(line);
    if (lineBytes > MAX_RECORD_BYTES || bytes + lineBytes > MAX_ARCHIVE_BYTES)
      throw new Error('The library exceeds the supported archive limits. No backup was created and no data was removed.');
    bytes += lineBytes; batchBytes += lineBytes; batch.push(line);
    if (batchBytes >= CHUNK_BYTES) { blobs.push(new Blob(batch)); batch = []; batchBytes = 0; }
    if (++records % 128 === 0) { canceled(signal); await pause(); }
  }
  canceled(signal);
  if (batch.length) blobs.push(new Blob(batch));
  return { blob: new Blob(blobs, { type: 'application/x-whats-next-backup' }), extension: 'wnbackup' };
}

function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('expected an object.');
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !keys.includes(key))) fail('unsupported field.');
  return record;
}

async function* lines(file: Blob, signal?: AbortSignal): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '';
  for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
    canceled(signal);
    pending += decoder.decode(await file.slice(offset, offset + CHUNK_BYTES).arrayBuffer(), { stream: true });
    let newline: number;
    while ((newline = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, newline);
      pending = pending.slice(newline + 1);
      if (line.length > MAX_RECORD_BYTES || size(line) + 1 > MAX_RECORD_BYTES) fail('record exceeds the 8 MiB limit.');
      yield line;
    }
    if (pending.length > MAX_RECORD_BYTES) fail('record exceeds the 8 MiB limit.');
    if (offset % (CHUNK_BYTES * 32) === 0) await pause();
  }
  pending += decoder.decode();
  if (pending) {
    if (size(pending) + 1 > MAX_RECORD_BYTES) fail('record exceeds the 8 MiB limit.');
    yield pending;
  }
  canceled(signal);
}

/** Read incrementally. No database mutation is performed until all records and references validate. */
export async function parseBackupFile(file: Blob, signal?: AbortSignal): Promise<LibraryState> {
  canceled(signal);
  if (file.size > MAX_ARCHIVE_BYTES) throw new Error(BACKUP_BUDGET_ERROR);
  const prefix = await file.slice(0, 128).text();
  if (!prefix.replace(/^\uFEFF/, '').startsWith(`{"format":"${FORMAT}"`)) {
    if (file.size > MAX_BACKUP_BYTES)
      throw new Error('This is a legacy JSON backup larger than 32 MiB. Convert it with scripts/convert-legacy-backup.mjs, then import the .wnbackup file. Your library was not replaced.');
    const json = await file.text(); canceled(signal);
    return parseBackup(json.replace(/^\uFEFF/, ''));
  }
  const budget = createBackupBudget();
  const normalizedAdmission = createArchiveAdmission();
  let recordsRead = 0;
  let state: LibraryState | undefined;
  let expected: Record<Section, number> | undefined;
  const seen = Object.fromEntries(SECTIONS.map((key) => [key, 0])) as Record<Section, number>;
  const mediaIds = new Set<string>();
  const playlistIds = new Set<string>();
  const eventIds = new Set<string>();
  const siteIds = new Set<string>();
  const siteUrls = new Set<string>();
  const linkPairs = new Set<string>();
  let sectionIndex = 0;
  let ended = false;
  for await (const line of lines(file, signal)) {
    if (++recordsRead % 128 === 0) { await pause(); canceled(signal); }
    if (!line.trim()) continue;
    if (ended) fail('unexpected content after the end marker.');
    let raw: unknown;
    try { raw = JSON.parse(line); } catch { return fail('a record is not valid JSON.'); }
    budget.add(raw);
    if (!state) {
      const header = object(raw, ['format', 'version', 'revision', 'settings', 'preferredSiteId', 'counts']);
      if (header.format !== FORMAT || (header.version !== 1 && header.version !== 2)) fail('unsupported format version.');
      const counts = object(header.counts, SECTIONS);
      if (header.version === 1) {
        if (counts.episodeTracking !== undefined || counts.savedFilters !== undefined) fail('version 1 cannot contain version 2 collections.');
        counts.episodeTracking = 0; counts.savedFilters = 0;
      }
      for (const key of SECTIONS) {
        if (!Number.isInteger(counts[key]) || (counts[key] as number) < 0 || (counts[key] as number) > LIMITS[key]) fail(`unsupported ${key} count.`);
      }
      expected = counts as Record<Section, number>;
      state = validateBackup({ version: 1, revision: header.revision, settings: header.settings,
        media: {}, progress: {}, aliases: {}, playlists: [], history: [], achievements: {} });
      state.watchSites!.preferredSiteId = header.preferredSiteId === null ? null : validateId(header.preferredSiteId);
      normalizedAdmission.add({ ...header, settings: state.settings, preferredSiteId: state.watchSites!.preferredSiteId });
      continue;
    }
    if (!Array.isArray(raw)) fail('expected a record array.');
    const entry = raw as unknown[];
    if (entry[0] === 'end') {
      if (entry.length !== 2 || entry[1] !== Object.values(seen).reduce((a, b) => a + b, 0) || SECTIONS.some((key) => seen[key] !== expected![key])) fail('incomplete archive or mismatched counts.');
      normalizedAdmission.add(entry);
      ended = true; continue;
    }
    const section = entry[0] as Section;
    const index = SECTIONS.indexOf(section);
    if (index < sectionIndex || index < 0) fail('unknown or out-of-order section.');
    sectionIndex = index;
    if (++seen[section] > expected![section]) fail(`too many ${section} records.`);
    if (['media', 'progress', 'aliases', 'achievements', 'episodeTracking'].includes(section)) {
      if (entry.length !== 3) fail('invalid keyed record.');
      const key = validateId(entry[1]);
      const collection = state[section as 'media' | 'progress' | 'aliases' | 'achievements' | 'episodeTracking'] as Record<string, unknown>;
      if (Object.hasOwn(collection, key)) fail('duplicate record key.');
      if (section === 'media') {
        const media = validateMedia(entry[2]);
        if (media.id !== key) fail('title key does not match its ID.');
        collection[key] = media; mediaIds.add(key);
      } else if (section === 'progress') collection[key] = validateProgress(entry[2]);
      else if (section === 'aliases') collection[key] = validateId(entry[2]);
      else if (section === 'episodeTracking') collection[key] = validateTitleTracking(entry[2]);
      else {
        if (typeof entry[2] !== 'string' || entry[2].length > 40) fail('invalid achievement date.');
        collection[key] = entry[2];
      }
    } else {
      if (entry.length !== 2) fail('invalid list record.');
      if (section === 'savedFilters') {
        const filter = validateSavedFilters([entry[1]])[0];
        if (state.savedFilters!.some(f => f.id === filter.id)) fail('duplicate saved filter.');
        state.savedFilters!.push(filter);
      } else if (section === 'playlists') {
        const playlist = validatePlaylist(entry[1], mediaIds);
        if (playlistIds.has(playlist.id)) fail('duplicate playlist.');
        playlistIds.add(playlist.id); state.playlists.push(playlist);
      } else if (section === 'history') {
        const event = validateHistoryEvent(entry[1], mediaIds);
        if (eventIds.has(event.id)) fail('duplicate history event.');
        eventIds.add(event.id); state.history.push(event);
      } else if (section === 'sites') {
        const site = validateWatchSites({ sites: [entry[1]], preferredSiteId: null, links: [] }).sites[0];
        if (siteIds.has(site.id) || siteUrls.has(site.url)) fail('duplicate watch site.');
        siteIds.add(site.id); siteUrls.add(site.url); state.watchSites!.sites.push(site);
      } else {
        const rawLink = object(entry[1], ['mediaId', 'siteId', 'url']);
        const site = state.watchSites!.sites.find((site) => site.id === rawLink.siteId);
        if (!site) fail('title link references a missing site.');
        const link = validateWatchSites({ sites: [site], preferredSiteId: null, links: [rawLink] }, mediaIds).links[0];
        const pair = JSON.stringify([link.mediaId, link.siteId]);
        if (linkPairs.has(pair)) fail('duplicate title link.');
        linkPairs.add(pair); state.watchSites!.links.push(link);
      }
    }
    // URL normalization can expand short Unicode inputs. Charge the retained value,
    // not only the raw wire record, before accepting any more records.
    const collection = section === 'sites' || section === 'links' ? state.watchSites![section] : state[section];
    normalizedAdmission.add(Array.isArray(collection)
      ? [section, collection[collection.length - 1]]
      : [section, entry[1], (collection as Record<string, unknown>)[entry[1] as string]]);
  }
  if (!state || !ended) fail('archive is incomplete; the end marker is missing.');
  canceled(signal);
  // Let Cancel land before the final reference validation and persistence step.
  await pause(); canceled(signal);
  const validated = validateBackup(state);
  assertArchiveAdmission(validated);
  return validated;
}


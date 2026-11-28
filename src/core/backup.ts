import { validateTrackingMap } from './episode-tracking';
import { validateSavedFilters } from './organization';
import { assertArchiveAdmission } from './backup-records';
import { createBackupBudget } from './backup-budget';
import { ARCHIVE_LIMITS } from './archive-format.mjs';
import { validateWatchSites } from './watch-sites';
import type { HistoryEvent, LibraryState, Media, Playlist, Settings, WatchProgress } from './types';

export const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
export const MAX_PROGRESS_NOTE_LENGTH = 20_000;
const RESERVED = new Set(['__proto__', 'prototype', 'constructor']);
const MAX_TITLES = ARCHIVE_LIMITS.media;
const MAX_HISTORY = ARCHIVE_LIMITS.history;
const statuses = ['planned', 'watching', 'completed', 'on_hold', 'dropped'];
const providers = ['tvmaze', 'tmdb', 'custom'];
const kinds = ['tv', 'anime', 'movie', 'custom'];

function fail(message: string): never {
  throw new Error(`Invalid backup: ${message}`);
}

function object(value: unknown, name: string, keys?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    fail(`${name} must be an object.`);
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) fail(`${name} has an unsupported prototype.`);
  for (const key of Object.keys(value)) {
    if (RESERVED.has(key) || (keys && !keys.includes(key)))
      fail(`${name} contains an unsupported field.`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, name: string, max: number, allowEmpty = true): string {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) {
    fail(`${name} must be ${allowEmpty ? '' : 'nonempty '}text of at most ${max} characters.`);
  }
  return value;
}

export function validateId(value: unknown, name = 'ID'): string {
  const id = text(value, name, 200, false);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(id) || RESERVED.has(id))
    fail(`${name} is not a safe identifier.`);
  return id;
}

function number(value: unknown, name: string, max: number, integer = true, min = 0): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  ) {
    fail(`${name} must be a ${integer ? 'whole ' : ''}number from ${min} to ${max}.`);
  }
  return value;
}

function date(value: unknown, name: string): string {
  const result = text(value, name, 40, false);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(result) || !Number.isFinite(Date.parse(result)))
    fail(`${name} must be an ISO date.`);
  return result;
}

function array(value: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max)
    fail(`${name} must be a list with at most ${max} entries.`);
  return value;
}

function url(value: unknown, name: string): string {
  const result = text(value, name, 2_048, false);
  try {
    const parsed = new URL(result);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password)
      fail(`${name} must use HTTPS without credentials.`);
  } catch {
    fail(`${name} must be a valid HTTPS URL without credentials.`);
  }
  return result;
}

export function validateMedia(value: unknown): Media {
  const m = object(value, 'title', [
    'id',
    'provider',
    'providerId',
    'kind',
    'title',
    'description',
    'imageUrl',
    'backdropUrl',
    'sourceUrl',
    'year',
    'genres',
    'showType',
    'rating',
    'ratingCount',
    'totalEpisodes',
    'totalSeasons',
    'runtimeMinutes',
    'airingStatus',
    'externalIds',
  ]);
  const id = validateId(m.id, 'title ID');
  if (!providers.includes(String(m.provider)) || !kinds.includes(String(m.kind)))
    fail('the title provider or kind is unsupported.');
  const providerId = text(m.providerId, 'provider ID', 100, false);
  if (m.provider !== 'custom' && !/^\d+$/.test(providerId)) fail('provider IDs must be numeric.');
  if (
    m.provider === 'tvmaze' &&
    (id !== `tvmaze:${providerId}` || !['tv', 'anime'].includes(String(m.kind)))
  )
    fail('TVmaze identity is inconsistent.');
  if (
    m.provider === 'tmdb' &&
    (id !== `tmdb:${m.kind === 'movie' ? 'movie' : 'tv'}:${providerId}` || m.kind === 'custom')
  )
    fail('TMDB identity is inconsistent.');
  if (m.provider === 'custom' && !id.startsWith('custom:'))
    fail('custom title IDs must use their own namespace.');
  const result: Media = {
    id,
    provider: m.provider as Media['provider'],
    providerId,
    kind: m.kind as Media['kind'],
    title: text(m.title, 'title name', 500, false),
    description: text(m.description, 'description', 50_000),
    genres: array(m.genres, 'genres', 50).map((g) => text(g, 'genre', 100, false)),
  };
  for (const key of ['imageUrl', 'backdropUrl', 'sourceUrl'] as const)
    if (m[key] !== undefined) result[key] = url(m[key], key);
  for (const key of ['totalEpisodes', 'totalSeasons', 'ratingCount'] as const)
    if (m[key] !== undefined)
      result[key] = number(m[key], key, key === 'ratingCount' ? 1_000_000_000 : 1_000_000);
  if (m.showType !== undefined) result.showType = text(m.showType, 'show type', 100, false);
  if (m.rating !== undefined) result.rating = number(m.rating, 'rating', 10, false);
  if (m.year !== undefined) result.year = number(m.year, 'year', 9999, true, 1800);
  if (m.runtimeMinutes !== undefined)
    result.runtimeMinutes = number(m.runtimeMinutes, 'runtime', 1_000_000, false);
  if (m.airingStatus !== undefined)
    result.airingStatus = text(m.airingStatus, 'airing status', 100);
  if (m.externalIds !== undefined) {
    const ids = object(m.externalIds, 'external IDs', ['imdb', 'tvdb']);
    result.externalIds = {};
    if (ids.imdb !== undefined) {
      const imdb = text(ids.imdb, 'IMDb ID', 30);
      if (!/^tt\d{5,15}$/.test(imdb)) fail('IMDb ID is invalid.');
      result.externalIds.imdb = imdb;
    }
    if (ids.tvdb !== undefined) {
      const tvdb = text(ids.tvdb, 'TVDB ID', 30);
      if (!/^\d{1,15}$/.test(tvdb)) fail('TVDB ID is invalid.');
      result.externalIds.tvdb = tvdb;
    }
  }
  return result;
}

export function validateProgress(value: unknown): WatchProgress {
  const p = object(value, 'watch progress', [
    'status',
    'episodesWatched',
    'season',
    'episode',
    'positionMinutes',
    'notes',
    'userRating',
    'updatedAt',
    'completedAt',
  ]);
  if (!statuses.includes(String(p.status))) fail('watch status is unsupported.');
  const result: WatchProgress = {
    status: p.status as WatchProgress['status'],
    episodesWatched: number(p.episodesWatched, 'episodes watched', 1_000_000),
    season: number(p.season, 'season', 1_000_000),
    episode: number(p.episode, 'episode', 1_000_000),
    positionMinutes: number(p.positionMinutes, 'timestamp', 1_000_000, false),
    notes: text(p.notes, 'notes', MAX_PROGRESS_NOTE_LENGTH),
    userRating: p.userRating === null ? null : number(p.userRating, 'personal rating', 10, false),
    updatedAt: date(p.updatedAt, 'progress update time'),
    completedAt: p.completedAt === null ? null : date(p.completedAt, 'completion time'),
  };
  if ((result.status === 'completed') !== (result.completedAt !== null))
    fail('completion status and completion time disagree.');
  return result;
}

function validateSettings(value: unknown): Settings {
  const s = object(value, 'settings', [
    'soundEnabled',
    'celebrationsEnabled',
    'compactCards',
    'theme',
    'accent',
    'posterSize',
    'reducedMotion',
    'episodeInboxEnabled',
  ]);
  for (const key of ['soundEnabled', 'celebrationsEnabled', 'compactCards'])
    if (typeof s[key] !== 'boolean') fail(`${key} must be true or false.`);
  if (s.theme !== 'dark' && s.theme !== 'light' && s.theme !== 'system' && s.theme !== 'oled') fail('theme is unsupported.');
  if (s.accent !== undefined && !['violet', 'mint', 'blue', 'rose', 'amber'].includes(s.accent as string)) fail('accent is unsupported.');
  if (s.posterSize !== undefined && !['small', 'medium', 'large'].includes(s.posterSize as string)) fail('poster size is unsupported.');
  if (s.episodeInboxEnabled !== undefined && typeof s.episodeInboxEnabled !== 'boolean') fail('episodeInboxEnabled must be true or false.');
  if (s.reducedMotion !== undefined && typeof s.reducedMotion !== 'boolean') fail('reducedMotion must be true or false.');
  return s as unknown as Settings;
}

/** Shared per-record validators keep streamed archive restoration linear in library size. */
export function validatePlaylist(value: unknown, mediaIds: ReadonlySet<string>): Playlist {
  const p = object(value, 'playlist', ['id', 'name', 'description', 'color', 'mediaIds', 'createdAt', 'updatedAt']);
  const id = validateId(p.id, 'playlist ID');
  const color = text(p.color, 'playlist color', 9);
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) fail('playlist colors must be six-digit hex colors.');
  const ids = array(p.mediaIds, 'playlist titles', MAX_TITLES).map((id) => validateId(id));
  if (new Set(ids).size !== ids.length || ids.some((id) => !mediaIds.has(id)))
    fail('playlist titles must be unique and refer to existing records.');
  return { id, name: text(p.name, 'playlist name', 160, false),
    description: text(p.description, 'playlist description', 2_000), color, mediaIds: ids,
    createdAt: date(p.createdAt, 'playlist creation time'), updatedAt: date(p.updatedAt, 'playlist update time') };
}

export function validateHistoryEvent(value: unknown, mediaIds: ReadonlySet<string>): HistoryEvent {
  const h = object(value, 'history event', ['id', 'mediaId', 'timestamp', 'type', 'progress']);
  const id = validateId(h.id, 'history event ID');
  const mediaId = validateId(h.mediaId, 'history title ID');
  if (!mediaIds.has(mediaId)) fail('history contains a missing title.');
  if (!['added', 'progress', 'completed', 'status'].includes(String(h.type))) fail('history event type is unsupported.');
  return { id, mediaId, timestamp: date(h.timestamp, 'history time'), type: h.type as HistoryEvent['type'],
    progress: validateProgress(h.progress) };
}

/** Shared schema count ceilings; export additionally enforces byte and decoded-memory budgets. */
export function assertLibraryCapacity(state: LibraryState): void {
  const tracking = Object.values(state.episodeTracking ?? {});
  if (tracking.reduce((n, t) => n + t.episodes.length + t.sessions.reduce((m, s) => m + Object.keys(s.marks).length, 0), 0) > 100_000) throw new Error('This library has reached its 100,000 episode-record limit. Nothing was removed.');
  const counts = {
    media: Object.keys(state.media).length, progress: Object.keys(state.progress).length,
    aliases: Object.keys(state.aliases).length, playlists: state.playlists.length,
    history: state.history.length, achievements: Object.keys(state.achievements).length,
    episodeTracking: Object.keys(state.episodeTracking ?? {}).length, savedFilters: state.savedFilters?.length ?? 0,
    sites: state.watchSites?.sites.length ?? 0, links: state.watchSites?.links.length ?? 0,
  };
  for (const key of Object.keys(counts) as Array<keyof typeof counts>) {
    if (counts[key] > ARCHIVE_LIMITS[key])
      throw new Error(`The library has reached its ${ARCHIVE_LIMITS[key].toLocaleString('en-US')}-${key} limit. Export a backup before reorganizing your library. Nothing was removed.`);
  }
}

/** Parse into fresh, whitelisted objects; never merge untrusted JSON into live state. */
export function validateBackup(value: unknown): LibraryState {
  const raw = object(value, 'library', [
    'version',
    'revision',
    'media',
    'aliases',
    'progress',
    'playlists',
    'history',
    'achievements',
    'settings',
    'watchSites',
    'episodeTracking',
    'savedFilters',
  ]);
  if (raw.version !== 1 && raw.version !== 2) fail('this file uses an unsupported version.');
  if (raw.version === 1 && (raw.episodeTracking !== undefined || raw.savedFilters !== undefined)) fail('version 1 cannot contain version 2 collections.');
  const mediaRaw = object(raw.media, 'titles');
  const progressRaw = object(raw.progress, 'progress');
  const aliasRaw = object(raw.aliases, 'aliases');
  const badgesRaw = object(raw.achievements, 'achievements');
  if (Object.keys(mediaRaw).length > MAX_TITLES || Object.keys(aliasRaw).length > MAX_TITLES * 3)
    fail('this library is too large.');
  const media: Record<string, Media> = {};
  for (const [key, value] of Object.entries(mediaRaw)) {
    const parsed = validateMedia(value);
    if (key !== parsed.id) fail('a title key does not match its ID.');
    media[key] = parsed;
  }
  const progress: Record<string, WatchProgress> = {};
  for (const [key, value] of Object.entries(progressRaw)) {
    validateId(key);
    if (!Object.hasOwn(media, key)) fail('watch progress references a missing title.');
    progress[key] = validateProgress(value);
  }
  if (Object.keys(progress).length !== Object.keys(media).length)
    fail('each title must have a watch record.');
  const aliases: Record<string, string> = {};
  for (const [key, value] of Object.entries(aliasRaw)) {
    validateId(key);
    const target = validateId(value, 'alias destination');
    if (Object.hasOwn(media, key) || !Object.hasOwn(media, target) || key === target)
      fail('aliases must point directly to an existing title.');
    aliases[key] = target;
  }
  const mediaIds = new Set(Object.keys(media));
  const playlistIds = new Set<string>();
  const playlists = array(raw.playlists, 'playlists', 1_000).map((value) => {
    const playlist = validatePlaylist(value, mediaIds);
    if (playlistIds.has(playlist.id)) fail('playlist IDs must be unique.');
    playlistIds.add(playlist.id);
    return playlist;
  });
  const historyIds = new Set<string>();
  const history = array(raw.history, 'history', MAX_HISTORY).map((value) => {
    const event = validateHistoryEvent(value, mediaIds);
    if (historyIds.has(event.id)) fail('history contains a duplicate event.');
    historyIds.add(event.id);
    return event;
  });
  const achievements: Record<string, string> = {};
  if (Object.keys(badgesRaw).length > 200) fail('there are too many achievements.');
  for (const [key, value] of Object.entries(badgesRaw))
    achievements[validateId(key)] = date(value, 'achievement time');
  const normalized: LibraryState = {
    version: 2,
    episodeTracking: validateTrackingMap(raw.episodeTracking, { media, aliases }),
    // Persisted names may have been distinct under an older OS locale.
    savedFilters: validateSavedFilters(raw.savedFilters, { persisted: true }),
    revision: number(raw.revision, 'revision', Number.MAX_SAFE_INTEGER),
    media,
    aliases,
    progress,
    playlists,
    history,
    achievements,
    settings: validateSettings(raw.settings),
    watchSites: validateWatchSites(raw.watchSites, new Set(Object.keys(media))),
  };
  assertLibraryCapacity(normalized);
  return normalized;
}

export function parseBackup(json: string): LibraryState {
  if (typeof json !== 'string' || json.length > MAX_BACKUP_BYTES || new TextEncoder().encode(json).byteLength > MAX_BACKUP_BYTES)
    fail('the file exceeds the 32 MB import limit.');
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    fail('the file is not valid JSON.');
  }
  createBackupBudget().add(raw);
  const state = validateBackup(raw);
  assertArchiveAdmission(state);
  return state;
}



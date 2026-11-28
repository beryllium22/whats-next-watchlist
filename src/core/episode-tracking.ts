import { MAX_RECORD_BYTES } from './archive-format.mjs';
import { nextRevision } from './progress-edit';
import type { LibraryState, Media } from './types';
import type { EpisodeAction, TitleTracking, TrackedEpisode, WatchSession } from './episode-types';

export const MAX_TRACKED_EPISODES = 5_000;
const fail = (message: string): never => {
  throw new Error(`Invalid episode tracking: ${message}`);
};
const obj = (v: unknown, keys: string[]): Record<string, unknown> => {
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(v))
  )
    return fail('expected an object.');
  if (Object.keys(v).some((k) => !keys.includes(k))) return fail('unsupported field.');
  return v as Record<string, unknown>;
};
const str = (v: unknown, max: number, empty = false): string =>
  typeof v === 'string' && v.length <= max && (empty || v.trim()) ? v : fail('invalid text.');
const id = (v: unknown): string => {
  const s = str(v, 200);
  return /^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(s) &&
    !['__proto__', 'constructor', 'prototype'].includes(s)
    ? s
    : fail('invalid identifier.');
};
const time = (v: unknown): string => {
  const s = str(v, 40);
  return /^\d{4}-\d{2}-\d{2}T/.test(s) && Number.isFinite(Date.parse(s))
    ? s
    : fail('invalid time.');
};
const integer = (v: unknown, max = 100_000): number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max
    ? v
    : fail('invalid number.');
const arr = (v: unknown, max: number): unknown[] =>
  Array.isArray(v) && v.length <= max ? v : fail('too many entries or invalid list.');
export function validateTrackedEpisode(value: unknown): TrackedEpisode {
  const e = obj(value, ['id', 'season', 'number', 'title', 'airdate', 'airstamp', 'special']);
  const result: TrackedEpisode = {
    id: id(e.id),
    season: integer(e.season, 10_000),
    number: integer(e.number, 100_000),
    title: str(e.title, 500, true),
  };
  if (!/^(tvmaze:episode:\d+|manual:\d+:\d+)$/.test(result.id))
    fail('unsupported episode identity.');
  if (result.id.startsWith('manual:') && result.id !== `manual:${result.season}:${result.number}`)
    fail('manual episode identity disagrees with its numbers.');
  if (e.airdate !== undefined) {
    const d = str(e.airdate, 10);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
      !Number.isFinite(Date.parse(d)) ||
      new Date(d).toISOString().slice(0, 10) !== d
    )
      fail('invalid air date.');
    result.airdate = d;
  }
  if (e.airstamp !== undefined) result.airstamp = time(e.airstamp);
  if (e.special !== undefined) {
    if (typeof e.special !== 'boolean') fail('invalid special flag.');
    result.special = e.special as boolean;
  }
  return result;
}
export function emptyTracking(now: string): TitleTracking {
  return {
    episodes: [],
    sourceId: null,
    checkedAt: null,
    sessions: [
      {
        id: 'original',
        name: 'Original viewing',
        startedAt: now,
        finishedAt: null,
        marks: {},
        manualCount: 0,
      },
    ],
    activeSessionId: 'original',
    dismissed: [],
    snoozedUntil: null,
  };
}
export function validateTitleTracking(value: unknown): TitleTracking {
  const t = obj(value, [
    'episodes',
    'sourceId',
    'checkedAt',
    'sessions',
    'activeSessionId',
    'dismissed',
    'snoozedUntil',
  ]);
  const episodes = arr(t.episodes, MAX_TRACKED_EPISODES).map(validateTrackedEpisode);
  if (new Set(episodes.map((e) => e.id)).size !== episodes.length) fail('duplicate episodes.');
  const sourceId = t.sourceId === null ? null : id(t.sourceId);
  if (sourceId !== null && !/^tvmaze:\d+$/.test(sourceId)) fail('unsupported episode source.');
  if (episodes.length && (!sourceId || t.checkedAt === null))
    fail('cached episodes need their source and checked time.');
  if (episodes.some((e) => !e.id.startsWith('tvmaze:episode:')))
    fail('provider cache includes a manual episode.');
  const sessions = arr(t.sessions, 100).map((value): WatchSession => {
    const s = obj(value, ['id', 'name', 'startedAt', 'finishedAt', 'marks', 'manualCount']);
    const raw = s.marks;
    if (
      !raw ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(raw))
    )
      fail('invalid marks.');
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length > MAX_TRACKED_EPISODES) fail('too many episode marks.');
    const marks: WatchSession['marks'] = {};
    for (const [key, value] of entries) {
      id(key);
      const m = obj(value, ['episode', 'status', 'updatedAt']);
      const episode = validateTrackedEpisode(m.episode);
      if (key !== episode.id || !['watched', 'skipped'].includes(String(m.status)))
        fail('invalid episode mark.');
      marks[key] = {
        episode,
        status: m.status as 'watched' | 'skipped',
        updatedAt: time(m.updatedAt),
      };
    }
    return {
      id: id(s.id),
      name: str(s.name, 100),
      startedAt: time(s.startedAt),
      finishedAt: s.finishedAt === null ? null : time(s.finishedAt),
      marks,
      manualCount: integer(s.manualCount),
    };
  });
  if (sessions.reduce((n, s) => n + Object.keys(s.marks).length, 0) > MAX_TRACKED_EPISODES)
    fail('too many marks across viewing sessions.');
  if (
    !sessions.length ||
    !sessions.some((s) => s.id === 'original') ||
    new Set(sessions.map((s) => s.id)).size !== sessions.length
  )
    fail('invalid viewing sessions.');
  const activeSessionId = id(t.activeSessionId);
  if (!sessions.some((s) => s.id === activeSessionId)) fail('active session is missing.');
  const dismissed = arr(t.dismissed, MAX_TRACKED_EPISODES).map(id);
  if (new Set(dismissed).size !== dismissed.length) fail('duplicate dismissed episodes.');
  const normalized = {
    episodes,
    sourceId,
    checkedAt: t.checkedAt === null ? null : time(t.checkedAt),
    sessions,
    activeSessionId,
    dismissed,
    snoozedUntil: t.snoozedUntil === null ? null : time(t.snoozedUntil),
  };
  if (new TextEncoder().encode(JSON.stringify(normalized)).byteLength + 250 > MAX_RECORD_BYTES)
    fail('this title exceeds the safe backup record limit.');
  return normalized;
}
export function validateTrackingMap(
  value: unknown,
  state: Pick<LibraryState, 'media' | 'aliases'>,
): Record<string, TitleTracking> {
  if (value === undefined) return {};
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    fail('invalid tracking map.');
  if (Object.keys(value as object).length > 20_000) fail('too many tracked titles.');
  const result: Record<string, TitleTracking> = {};
  let totalEntries = 0;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    id(key);
    if (!Object.hasOwn(state.media, key)) fail('tracking references a missing title.');
    const t = validateTitleTracking(entry);
    totalEntries +=
      t.episodes.length + t.sessions.reduce((n, s) => n + Object.keys(s.marks).length, 0);
    if (totalEntries > 100_000) fail('too many episode records in this library.');
    if (t.sourceId && t.sourceId !== key && state.aliases[t.sourceId] !== key)
      fail('episode source does not match this title.');
    result[key] = t;
  }
  return result;
}
export function reduceEpisodeTracking(
  state: LibraryState,
  action: EpisodeAction,
  now: string,
): LibraryState {
  const key = Object.hasOwn(state.media, action.mediaId)
    ? action.mediaId
    : state.aliases[action.mediaId];
  if (!key || !Object.hasOwn(state.media, key))
    throw new Error('Save this title to your library first.');
  const current = state.episodeTracking?.[key] ?? emptyTracking(now);
  let next = structuredClone(current);
  if (action.type === 'cache') {
    if (action.sourceId !== key && state.aliases[action.sourceId] !== key)
      throw new Error('The episode source no longer matches this title.');
    next = { ...next, episodes: action.episodes, sourceId: action.sourceId, checkedAt: now };
  } else if (action.type === 'startRewatch') {
    if (next.sessions.length >= 100)
      throw new Error('This title has reached its 100-viewing limit.');
    const session: WatchSession = {
      id: `rewatch:${crypto.randomUUID()}`,
      name: action.name.trim() || `Rewatch ${next.sessions.length}`,
      startedAt: now,
      finishedAt: null,
      marks: {},
      manualCount: 0,
    };
    next.sessions.push(session);
    next.activeSessionId = session.id;
  } else if (action.type === 'selectSession') next.activeSessionId = action.sessionId;
  else if (action.type === 'dismissEpisode')
    next.dismissed = [...new Set([...next.dismissed, action.episodeId])];
  else if (action.type === 'restoreDismissed') next.dismissed = [];
  else if (action.type === 'snooze') next.snoozedUntil = action.until;
  else {
    const session = next.sessions.find((s) => s.id === action.sessionId);
    if (!session) throw new Error('That viewing session no longer exists.');
    if (action.type === 'mark') {
      if (
        action.episode.id.startsWith('tvmaze:episode:') &&
        !current.episodes.some((e) => e.id === action.episode.id) &&
        !current.sessions.some((s) => s.marks[action.episode.id])
      )
        throw new Error('Refresh this title before marking an unknown provider episode.');
      if (action.status === 'unmarked') delete session.marks[action.episode.id];
      else
        session.marks[action.episode.id] = {
          episode: action.episode,
          status: action.status,
          updatedAt: now,
        };
    } else if (action.type === 'finishSession') session.finishedAt = action.finished ? now : null;
    else if (action.type === 'sessionCount') session.manualCount = action.count;
  }
  next = validateTitleTracking(next);
  if (JSON.stringify(next) === JSON.stringify(current) && state.episodeTracking?.[key])
    return state;
  return {
    ...state,
    version: 2,
    revision: nextRevision(state.revision),
    episodeTracking: { ...state.episodeTracking, [key]: next },
  };
}
/** Preserve both original ledgers on identity merge rather than guessing which marks win. */
export function mergeTracking(
  state: LibraryState,
  keepId: string,
  removeId: string,
): Record<string, TitleTracking> {
  const result = { ...state.episodeTracking };
  const a = result[keepId];
  const b = result[removeId];
  delete result[removeId];
  if (!b) return result;
  if (!a) {
    result[keepId] = b;
    return result;
  }
  const sessions = [...a.sessions];
  for (const s of b.sessions) {
    const id = sessions.some((x) => x.id === s.id) ? `merged:${crypto.randomUUID()}` : s.id;
    sessions.push({
      ...s,
      id,
      name: s.id === 'original' ? 'Original viewing (merged title)' : s.name,
    });
  }
  if (sessions.length > 100)
    throw new Error(
      'Merging these titles would exceed the viewing-session limit. Nothing was merged.',
    );
  const cache = (b.checkedAt ?? '') > (a.checkedAt ?? '') ? b : a;
  result[keepId] = validateTitleTracking({
    ...a,
    episodes: cache.episodes,
    sourceId: cache.sourceId,
    checkedAt: cache.checkedAt,
    sessions,
    dismissed: [...new Set([...a.dismissed, ...b.dismissed])],
  });
  return result;
}
export function sessionEpisodes(tracking: TitleTracking, session: WatchSession): TrackedEpisode[] {
  const map = new Map(tracking.episodes.map((e) => [e.id, e]));
  for (const mark of Object.values(session.marks))
    if (!map.has(mark.episode.id)) map.set(mark.episode.id, mark.episode);
  return [...map.values()].sort(
    (a, b) => a.season - b.season || a.number - b.number || a.id.localeCompare(b.id),
  );
}
export function episodeLabel(episode: TrackedEpisode, spoilers = false): string {
  return `${episode.special ? 'Special' : 'Episode'} S${episode.season} E${episode.number || '?'}${spoilers && episode.title ? `: ${episode.title}` : ''}`;
}
export function episodeTiming(
  episode: TrackedEpisode,
  now = Date.now(),
): 'aired' | 'upcoming' | 'unknown' {
  if (episode.airstamp) return Date.parse(episode.airstamp) <= now ? 'aired' : 'upcoming';
  // Without a timestamp, today's air date remains unknown until the day has passed.
  if (episode.airdate) {
    const today = new Date(now).toISOString().slice(0, 10);
    return episode.airdate < today ? 'aired' : episode.airdate > today ? 'upcoming' : 'unknown';
  }
  return 'unknown';
}
const DAY_MS = 86_400_000;
const INBOX_EPISODE_LIMIT = 5;

export function episodeInboxPreview(tracking: TitleTracking | undefined, now = Date.now()) {
  const original = tracking?.sessions.find((session) => session.id === 'original');
  const dismissed = new Set(tracking?.dismissed);
  const upcoming: { episode: TrackedEpisode; sortAt: number }[] = [];
  const recent: { episode: TrackedEpisode; sortAt: number }[] = [];
  let unannounced = 0;
  for (const episode of tracking?.episodes ?? []) {
    if (original?.marks[episode.id] || dismissed.has(episode.id)) continue;
    const date = episode.airstamp ?? episode.airdate;
    if (!date) {
      unannounced++;
      continue;
    }
    const dateStart = Date.parse(date);
    // Use the end of a date-only UTC day as a sort key, after exact times for that day.
    // Do not substitute a timestamp when classifying or displaying them.
    const sortAt = episode.airstamp ? dateStart : dateStart + DAY_MS - 1;
    // A date-only entry for today belongs with the upcoming schedule, not aired episodes.
    if (episodeTiming(episode, now) !== 'aired') upcoming.push({ episode, sortAt });
    else if (dateStart >= now - 30 * DAY_MS) recent.push({ episode, sortAt });
  }
  upcoming.sort((a, b) => a.sortAt - b.sortAt);
  recent.sort((a, b) => b.sortAt - a.sortAt);
  return {
    upcoming: upcoming.slice(0, INBOX_EPISODE_LIMIT).map(({ episode }) => episode),
    recent: recent
      .slice(0, Math.max(0, INBOX_EPISODE_LIMIT - upcoming.length))
      .map(({ episode }) => episode),
    unannounced,
    hasMore: upcoming.length + recent.length > INBOX_EPISODE_LIMIT,
  };
}
export function trackingSummary(
  tracking: TitleTracking,
  session: WatchSession,
  media: Media,
  now = Date.now(),
): string {
  if (session.finishedAt) return 'Viewing marked finished';
  const regular = tracking.episodes.filter((e) => !e.special);
  const aired = regular.filter((e) => episodeTiming(e, now) === 'aired');
  const remaining = aired.filter((e) => !session.marks[e.id]);
  if (aired.length && !remaining.length)
    return /ended/i.test(media.airingStatus ?? '') &&
      regular.every((e) => episodeTiming(e, now) === 'aired')
      ? 'All known aired episodes tracked'
      : 'Caught up with known aired episodes';
  return remaining.length
    ? `${remaining.length} known aired episode${remaining.length === 1 ? '' : 's'} left`
    : 'Episode schedule incomplete or not checked';
}

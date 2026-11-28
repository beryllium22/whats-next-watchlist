import { mergeTracking, reduceEpisodeTracking } from './episode-tracking';
import { WATCH_LATER_DESCRIPTION } from './playlist-summary';
import { emptyWatchSites, mergeWatchLinks, reduceWatchSites } from './watch-sites';
import { MAX_PROGRESS_NOTE_LENGTH, validateId, validateMedia, validateProgress } from './backup';
import type { HistoryEvent, LibraryAction, LibraryState, Media, WatchProgress } from './types';

export const ACHIEVEMENTS: ReadonlyArray<{
  id: string; title: string; description: string; target: number; metric: 'titles' | 'episodes' | 'playlists';
}> = [
  { id: 'first-episode', title: 'And… action!', description: 'Log your first episode.', target: 1, metric: 'episodes' },
  { id: 'first-finish', title: 'Roll the credits', description: 'Complete your first title.', target: 1, metric: 'titles' },
  { id: 'five-finishes', title: 'A great little collection', description: 'Complete 5 different titles.', target: 5, metric: 'titles' },
  { id: 'ten-finishes', title: 'Plot enthusiast', description: 'Complete 10 different titles.', target: 10, metric: 'titles' },
  { id: 'twenty-five-finishes', title: 'A world of stories', description: 'Complete 25 different titles.', target: 25, metric: 'titles' },
  { id: 'fifty-episodes', title: 'One more chapter', description: 'Log 50 episodes across your titles.', target: 50, metric: 'episodes' },
  { id: 'hundred-episodes', title: 'The long story', description: 'Log 100 episodes across your titles.', target: 100, metric: 'episodes' },
  { id: 'three-playlists', title: 'Curator in the making', description: 'Keep 3 playlists for your different moods.', target: 3, metric: 'playlists' },
];
const newId = (prefix: string) => `${prefix}:${crypto.randomUUID()}`;
const defaultProgress = (now = new Date().toISOString()): WatchProgress => ({
  status: 'planned', episodesWatched: 0, season: 1, episode: 0, positionMinutes: 0,
  notes: '', userRating: null, updatedAt: now, completedAt: null,
});
const identityIndexes = new WeakMap<LibraryState['media'], Map<string, string>>();
function identityIndex(media: LibraryState['media']): Map<string, string> {
  let index = identityIndexes.get(media);
  if (!index) {
    index = new Map();
    for (const title of Object.values(media)) {
      if (title.provider !== 'custom' && title.externalIds?.imdb) {
        const key = `${title.kind === 'movie' ? 'movie' : 'series'}:${title.externalIds.imdb}`;
        if (!index.has(key)) index.set(key, title.id);
      }
    }
    identityIndexes.set(media, index);
  }
  return index;
}
export function initialState(): LibraryState {
  const now = new Date().toISOString();
  return {
    version: 2, episodeTracking: {}, savedFilters: [], revision: 0, media: {}, aliases: {}, progress: {}, history: [], achievements: {},
    watchSites: emptyWatchSites(),
    playlists: [{ id: 'watch-later', name: 'Watch later', description: WATCH_LATER_DESCRIPTION, color: '#9b87ff', mediaIds: [], createdAt: now, updatedAt: now }],
    settings: { soundEnabled: false, celebrationsEnabled: true, compactCards: false, theme: 'dark' },
  };
}
/** Only provider identity or a verified external ID can join records; titles are never identity. */
export function resolveMediaId(state: LibraryState, candidate: Media | string): string | undefined {
  const id = typeof candidate === 'string' ? candidate : candidate.id;
  if (Object.hasOwn(state.media, id)) return id;
  if (Object.hasOwn(state.aliases, id) && Object.hasOwn(state.media, state.aliases[id])) return state.aliases[id];
  if (typeof candidate !== 'string' && candidate.provider !== 'custom' && candidate.externalIds?.imdb && /^tt\d{5,15}$/.test(candidate.externalIds.imdb)) {
    return identityIndex(state.media).get(`${candidate.kind === 'movie' ? 'movie' : 'series'}:${candidate.externalIds.imdb}`);
  }
  return undefined;
}
export function getProgress(state: LibraryState, id: string): WatchProgress {
  const canonical = resolveMediaId(state, id) ?? id;
  return Object.hasOwn(state.progress, canonical) ? state.progress[canonical] : defaultProgress('1970-01-01T00:00:00.000Z');
}
export function getStats(state: LibraryState): { total: number; completed: number; watching: number; episodes: number } {
  const progress = Object.values(state.progress);
  return {
    total: Object.keys(state.media).length,
    completed: progress.filter((p) => p.status === 'completed').length,
    watching: progress.filter((p) => p.status === 'watching').length,
    episodes: progress.reduce((sum, p) => sum + p.episodesWatched, 0),
  };
}
/** Lifetime unique completions and maximum logged positions prevent repeat-toggle farming. */
export function getAchievementMetrics(state: LibraryState): { titles: number; episodes: number; playlists: number } {
  const completed = new Set<string>();
  const episodes = new Map<string, number>();
  for (const [id, progress] of Object.entries(state.progress)) {
    if (progress.status === 'completed') completed.add(id);
    episodes.set(id, progress.episodesWatched);
  }
  for (const event of state.history) {
    const id = resolveMediaId(state, event.mediaId) ?? event.mediaId;
    if (event.progress.status === 'completed') completed.add(id);
    episodes.set(id, Math.max(episodes.get(id) ?? 0, event.progress.episodesWatched));
  }
  return { titles: completed.size, episodes: [...episodes.values()].reduce((sum, value) => sum + value, 0), playlists: state.playlists.length };
}
function award(state: LibraryState, now: string, changed: Array<'titles' | 'episodes' | 'playlists'>): LibraryState {
  const candidates = ACHIEVEMENTS.filter((badge) => changed.includes(badge.metric) && !Object.hasOwn(state.achievements, badge.id));
  if (!candidates.length) return state;
  const metrics = changed.every((metric) => metric === 'playlists') ? { titles: 0, episodes: 0, playlists: state.playlists.length } : getAchievementMetrics(state);
  const achievements = { ...state.achievements };
  for (const badge of candidates) if (metrics[badge.metric] >= badge.target) achievements[badge.id] = now;
  return { ...state, achievements };
}
function historyEvent(mediaId: string, type: HistoryEvent['type'], progress: WatchProgress, now: string): HistoryEvent {
  return { id: newId('event'), mediaId, type, timestamp: now, progress: { ...progress } };
}
function requireMedia(state: LibraryState, id: string): string {
  const canonical = resolveMediaId(state, id);
  if (!canonical) throw new Error('That title is no longer in your library.');
  return canonical;
}
function playlistFields(name: string, description: string, color: string) {
  if (typeof name !== 'string' || !name.trim() || name.length > 160) throw new Error('Give your playlist a name of 1–160 characters.');
  if (typeof description !== 'string' || description.length > 2_000) throw new Error('Playlist descriptions can contain up to 2,000 characters.');
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error('Choose a valid playlist color.');
  return { name: name.trim(), description: description.trim(), color };
}
function sameProgress(a: WatchProgress, b: WatchProgress): boolean {
  return a.status === b.status && a.episodesWatched === b.episodesWatched && a.season === b.season &&
    a.episode === b.episode && a.positionMinutes === b.positionMinutes && a.notes === b.notes && a.userRating === b.userRating;
}
export function reduceLibrary(state: LibraryState, action: LibraryAction, now = new Date().toISOString()): LibraryState {
  let next = { ...state, revision: state.revision + 1 };
  const changedMetrics: Array<'titles' | 'episodes' | 'playlists'> = [];
  switch (action.type) {
    case 'episodeTracking': {
      if (action.expectedRevision !== undefined && action.expectedRevision !== state.revision) throw new Error('Your library changed. Review the latest episode information and try again.');
      return reduceEpisodeTracking(state, action.action, now);
    }
    case 'addMedia': {
      const media = validateMedia(action.media);
      const existing = resolveMediaId(state, media);
      const id = existing ?? media.id;
      if (action.playlistId && !state.playlists.some((p) => p.id === action.playlistId)) throw new Error('Choose an existing playlist.');
      if (!existing) {
        if (Object.keys(state.media).length >= 20_000) throw new Error('This library has reached its 20,000-title limit.');
        const progress = defaultProgress(now);
        next.media = { ...state.media, [id]: media };
        next.progress = { ...state.progress, [id]: progress };
        next.history = [...state.history, historyEvent(id, 'added', progress, now)];
      } else if (id !== media.id) next.aliases = { ...state.aliases, [media.id]: id };
      if (action.playlistId) next.playlists = state.playlists.map((p) => p.id === action.playlistId && !p.mediaIds.includes(id) ? { ...p, mediaIds: [...p.mediaIds, id], updatedAt: now } : p);
      if (existing && (id === media.id || state.aliases[media.id] === id) && (!action.playlistId || state.playlists.find((p) => p.id === action.playlistId)?.mediaIds.includes(id))) return state;
      break;
    }
    case 'refreshMedia': {
      const incoming = validateMedia(action.media);
      const id = resolveMediaId(state, incoming);
      if (!id) return state;
      // Ratings, totals and artwork always retain their own source provenance.
      if (id !== incoming.id) {
        if (state.aliases[incoming.id] === id) return state;
        next.aliases = { ...state.aliases, [incoming.id]: id };
        break;
      }
      const refreshed: Media = { ...state.media[id], ...incoming };
      if (state.media[id].externalIds || incoming.externalIds) refreshed.externalIds = { ...state.media[id].externalIds, ...incoming.externalIds };
      // An external ID found later is metadata, not permission to combine two saved records.
      // Keep their journals, notes, and other title-specific state until the user links them.
      if (JSON.stringify(refreshed) === JSON.stringify(state.media[id])) return state;
      next.media = { ...state.media, [id]: refreshed };
      break;
    }
    case 'createPlaylist': {
      const id = action.id ? validateId(action.id, 'playlist ID') : newId('list');
      if (state.playlists.some((p) => p.id === id)) throw new Error('A playlist with that ID already exists.');
      if (state.playlists.length >= 1_000) throw new Error('This library has reached its 1,000-playlist limit.');
      const fields = playlistFields(action.name, action.description ?? '', action.color ?? '#9b87ff');
      if (state.playlists.some((p) => p.name.trim().toLowerCase() === fields.name.toLowerCase())) throw new Error('A playlist with that name already exists. Choose another name.');
      const base = action.media ? reduceLibrary(state, { type: 'addMedia', media: action.media }, now) : state;
      next = { ...base, revision: state.revision + 1 };
      next.playlists = [...base.playlists, { id, ...fields, mediaIds: action.media ? [requireMedia(base, action.media.id)] : [], createdAt: now, updatedAt: now }];
      changedMetrics.push('playlists');
      break;
    }
    case 'updatePlaylist': {
      if (!state.playlists.some((p) => p.id === action.id)) throw new Error('That playlist could not be found.');
      const fields = playlistFields(action.name, action.description, action.color);
      const current = state.playlists.find((p) => p.id === action.id)!;
      if (fields.name.toLowerCase() !== current.name.trim().toLowerCase() && state.playlists.some((p) => p.id !== action.id && p.name.trim().toLowerCase() === fields.name.toLowerCase())) throw new Error('A playlist with that name already exists. Choose another name.');
      next.playlists = state.playlists.map((p) => p.id === action.id ? { ...p, ...fields, updatedAt: now } : p);
      break;
    }
    case 'deletePlaylist':
      if (!state.playlists.some((p) => p.id === action.id)) return state;
      next.playlists = state.playlists.filter((p) => p.id !== action.id);
      break;
    case 'addToPlaylist':
    case 'removeFromPlaylist':
    case 'moveInPlaylist': {
      const id = requireMedia(state, action.mediaId);
      const playlist = state.playlists.find((p) => p.id === action.playlistId);
      if (!playlist) throw new Error('That playlist could not be found.');
      let ids = [...playlist.mediaIds];
      if (action.type === 'addToPlaylist') { if (ids.includes(id)) return state; ids.push(id); }
      if (action.type === 'removeFromPlaylist') { if (!ids.includes(id)) return state; ids = ids.filter((item) => item !== id); }
      if (action.type === 'moveInPlaylist') {
        const index = ids.indexOf(id); const target = index + action.direction;
        if (index < 0 || target < 0 || target >= ids.length) return state;
        [ids[index], ids[target]] = [ids[target], ids[index]];
      }
      next.playlists = state.playlists.map((p) => p.id === action.playlistId ? { ...p, mediaIds: ids, updatedAt: now } : p);
      break;
    }
    case 'setProgress': {
      const id = requireMedia(state, action.mediaId);
      const current = state.progress[id]; const patch = action.patch;
      const updated = { ...current, ...patch, updatedAt: now };
      if (patch.status === 'completed' && current.status !== 'completed') {
        if (state.media[id].totalEpisodes !== undefined) updated.episodesWatched = Math.max(updated.episodesWatched, state.media[id].totalEpisodes!);
      } else if (patch.episodesWatched !== undefined) {
        if (current.status === 'completed' && patch.status === undefined && patch.episodesWatched < current.episodesWatched) updated.status = patch.episodesWatched > 0 ? 'watching' : 'planned';
        if (current.status === 'planned' && patch.status === undefined && patch.episodesWatched > 0) updated.status = 'watching';
      }
      updated.completedAt = updated.status === 'completed' ? (current.completedAt ?? now) : null;
      const progress = validateProgress(updated);
      if (sameProgress(current, progress)) return state;
      const type = current.status !== 'completed' && progress.status === 'completed' ? 'completed' : current.status !== progress.status ? 'status' : 'progress';
      next.progress = { ...state.progress, [id]: progress };
      next.history = [...state.history, historyEvent(id, type, progress, now)];
      if (progress.episodesWatched > current.episodesWatched) changedMetrics.push('episodes');
      if (current.status !== 'completed' && progress.status === 'completed') changedMetrics.push('titles');
      break;
    }
    case 'watchSites': {
      let base = state; let change = action.action;
      if (change.type === 'saveLink') {
        if (action.media) {
          if (change.link.mediaId !== action.media.id && resolveMediaId(state, action.media) !== change.link.mediaId) throw new Error('The watch link does not match the selected title.');
          base = reduceLibrary(state, { type: 'addMedia', media: action.media }, now);
        }
        change = { ...change, link: { ...change.link, mediaId: requireMedia(base, change.link.mediaId) } };
      } else if (change.type === 'removeLink') change = { ...change, mediaId: requireMedia(base, change.mediaId) };
      const watchSites = reduceWatchSites(base.watchSites, change);
      if (base === state && watchSites === state.watchSites) return state;
      next = { ...base, watchSites, revision: state.revision + 1 };
      break;
    }
    case 'updateSettings': {
      const patch = action.patch;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Choose valid settings.');
      const keys = ['soundEnabled', 'celebrationsEnabled', 'compactCards', 'theme', 'accent', 'posterSize', 'reducedMotion', 'episodeInboxEnabled'];
      if (Object.keys(patch).some((key) => !keys.includes(key))) throw new Error('That setting is not supported.');
      const settings = { ...state.settings };
      for (const key of ['soundEnabled', 'celebrationsEnabled', 'compactCards', 'reducedMotion', 'episodeInboxEnabled'] as const) {
        if (patch[key] === undefined) continue;
        if (typeof patch[key] !== 'boolean') throw new Error('Setting values must be true or false.');
        settings[key] = patch[key];
      }
      if (patch.theme !== undefined) {
        if (patch.theme !== 'dark' && patch.theme !== 'light' && patch.theme !== 'system' && patch.theme !== 'oled') throw new Error('Choose a valid theme.');
        settings.theme = patch.theme;
      }
      if (patch.accent !== undefined) {
        if (!['violet', 'mint', 'blue', 'rose', 'amber'].includes(patch.accent)) throw new Error('Choose a valid accent color.');
        settings.accent = patch.accent;
      }
      if (patch.posterSize !== undefined) {
        if (!['small', 'medium', 'large'].includes(patch.posterSize)) throw new Error('Choose a valid poster size.');
        settings.posterSize = patch.posterSize;
        settings.compactCards = patch.posterSize === 'small';
      } else if (patch.compactCards !== undefined) {
        settings.posterSize = patch.compactCards ? 'small' : 'medium';
      }
      if (JSON.stringify(settings) === JSON.stringify(state.settings)) return state;
      next.settings = settings;
      return next;
    }
    case 'mergeMedia': {
      const keepId = requireMedia(state, action.keepId); const removeId = requireMedia(state, action.removeId);
      if (keepId === removeId) return state;
      if (state.media[keepId].provider !== 'custom' && state.media[removeId].provider !== 'custom' && (state.media[keepId].kind === 'movie') !== (state.media[removeId].kind === 'movie')) throw new Error('A movie and a series cannot share one watch record.');
      const keep = state.progress[keepId]; const remove = state.progress[removeId];
      // Episode, season and minute form one bookmark. Never splice the minute from another episode.
      const advanced = remove.episodesWatched > keep.episodesWatched ||
        (remove.episodesWatched === keep.episodesWatched && Date.parse(remove.updatedAt) > Date.parse(keep.updatedAt)) ? remove : keep;
      const completed = keep.status === 'completed' || remove.status === 'completed';
      const notes = [...new Set([keep.notes, remove.notes].filter(Boolean))].join('\n\n');
      if (notes.length > MAX_PROGRESS_NOTE_LENGTH)
        throw new Error('The combined notes exceed 20,000 characters. Keep these records separate, or save a copy of your notes before shortening them and trying again.');
      const progress = {
        ...advanced, status: completed ? ('completed' as const) : advanced.status,
        episodesWatched: Math.max(keep.episodesWatched, remove.episodesWatched),
        notes, userRating: keep.userRating ?? remove.userRating,
        completedAt: completed ? (keep.completedAt ?? remove.completedAt ?? now) : null, updatedAt: now,
      };
      next.media = { ...state.media }; delete next.media[removeId];
      next.progress = { ...state.progress, [keepId]: progress }; delete next.progress[removeId];
      next.aliases = Object.fromEntries(Object.entries(state.aliases).map(([key, value]) => [key, value === removeId ? keepId : value]));
      next.aliases[removeId] = keepId;
      next.watchSites = mergeWatchLinks(state.watchSites, keepId, removeId);
      next.episodeTracking = mergeTracking(state, keepId, removeId);
      next.playlists = state.playlists.map((p) => ({ ...p, mediaIds: [...new Set(p.mediaIds.map((id) => id === removeId ? keepId : id))], updatedAt: p.mediaIds.includes(removeId) ? now : p.updatedAt }));
      next.history = state.history.map((event) => event.mediaId === removeId ? { ...event, mediaId: keepId } : event);
      next.history = [...next.history, historyEvent(keepId, 'progress', progress, now)];
      break;
    }
  }
  if (next.aliases !== state.aliases && Object.keys(next.aliases).length > 60_000)
    throw new Error('This library has reached its 60,000-title-alias limit. No changes were saved.');
  if (next.history.length > 100_000) throw new Error('This library has reached its 100,000-event history limit. Export a backup before starting a separate library.');
  return award(next, now, changedMetrics);
}


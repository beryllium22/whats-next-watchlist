import type { TitleTracking, EpisodeAction } from './episode-types';
import type { SavedSmartFilter } from './organization';
import type { WatchSitesAction, WatchSitesState } from './watch-sites';

export type Provider = 'tvmaze' | 'tmdb' | 'custom';
export type MediaKind = 'tv' | 'anime' | 'movie' | 'custom';
export type WatchStatus = 'planned' | 'watching' | 'completed' | 'on_hold' | 'dropped';

export interface Media {
  id: string;
  provider: Provider;
  providerId: string;
  kind: MediaKind;
  title: string;
  description: string;
  imageUrl?: string;
  backdropUrl?: string;
  sourceUrl?: string;
  year?: number;
  genres: string[];
  /** Provider show format, distinct from genre (for example TVmaze Documentary). */
  showType?: string;
  rating?: number;
  ratingCount?: number;
  totalEpisodes?: number;
  totalSeasons?: number;
  runtimeMinutes?: number;
  airingStatus?: string;
  externalIds?: { imdb?: string; tvdb?: string };
}

export interface WatchProgress {
  status: WatchStatus;
  episodesWatched: number;
  season: number;
  episode: number;
  positionMinutes: number;
  notes: string;
  userRating: number | null;
  updatedAt: string;
  completedAt: string | null;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  color: string;
  mediaIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface HistoryEvent {
  id: string;
  mediaId: string;
  timestamp: string;
  type: 'added' | 'progress' | 'completed' | 'status';
  progress: WatchProgress;
}

export interface Settings {
  soundEnabled: boolean;
  celebrationsEnabled: boolean;
  compactCards: boolean;
  theme: 'dark' | 'light' | 'system' | 'oled';
  /** Optional for older version 1 libraries and backups. */
  accent?: 'violet' | 'mint' | 'blue' | 'rose' | 'amber';
  posterSize?: 'small' | 'medium' | 'large';
  reducedMotion?: boolean;
  episodeInboxEnabled?: boolean;
}

export interface LibraryState {
  version: 2;
  episodeTracking?: Record<string, TitleTracking>;
  savedFilters?: SavedSmartFilter[];
  revision: number;
  media: Record<string, Media>;
  aliases: Record<string, string>;
  progress: Record<string, WatchProgress>;
  playlists: Playlist[];
  history: HistoryEvent[];
  achievements: Record<string, string>;
  settings: Settings;
  /** Optional only for compatibility with pre-watch-sites version 1 libraries. */
  watchSites?: WatchSitesState;
}

export type LibraryAction =
  | { type: 'episodeTracking'; action: EpisodeAction; expectedRevision?: number }
  | { type: 'addMedia'; media: Media; playlistId?: string }
  | { type: 'refreshMedia'; media: Media }
  | { type: 'createPlaylist'; name: string; description?: string; color?: string; id?: string; media?: Media }
  | { type: 'updatePlaylist'; id: string; name: string; description: string; color: string }
  | { type: 'deletePlaylist'; id: string }
  | { type: 'addToPlaylist'; playlistId: string; mediaId: string }
  | { type: 'removeFromPlaylist'; playlistId: string; mediaId: string }
  | { type: 'moveInPlaylist'; playlistId: string; mediaId: string; direction: -1 | 1 }
  | { type: 'setProgress'; mediaId: string; patch: Partial<WatchProgress> }
  | { type: 'updateSettings'; patch: Partial<Settings> }
  | { type: 'watchSites'; action: WatchSitesAction; media?: Media }
  | { type: 'mergeMedia'; keepId: string; removeId: string };

export interface Episode {
  id: string;
  season: number;
  number: number;
  title: string;
}


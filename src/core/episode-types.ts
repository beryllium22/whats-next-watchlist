import type { Episode } from './types';

export interface TrackedEpisode extends Episode {
  /** Provider date without a known time is kept as a date, never guessed as midnight. */
  airdate?: string;
  airstamp?: string;
  special?: boolean;
}
export interface EpisodeMark {
  episode: TrackedEpisode;
  status: 'watched' | 'skipped';
  updatedAt: string;
}
export interface WatchSession {
  id: string;
  name: string;
  startedAt: string;
  finishedAt: string | null;
  marks: Record<string, EpisodeMark>;
  /** Useful for movies or a manual rewatch whose episode data is unavailable. */
  manualCount: number;
}
export interface TitleTracking {
  episodes: TrackedEpisode[];
  sourceId: string | null;
  checkedAt: string | null;
  sessions: WatchSession[];
  activeSessionId: string;
  dismissed: string[];
  snoozedUntil: string | null;
}
export type EpisodeAction =
  | { type: 'cache'; mediaId: string; sourceId: string; episodes: TrackedEpisode[] }
  | {
      type: 'mark';
      mediaId: string;
      sessionId: string;
      episode: TrackedEpisode;
      status: 'watched' | 'skipped' | 'unmarked';
    }
  | { type: 'startRewatch'; mediaId: string; name: string }
  | { type: 'selectSession'; mediaId: string; sessionId: string }
  | { type: 'finishSession'; mediaId: string; sessionId: string; finished: boolean }
  | { type: 'sessionCount'; mediaId: string; sessionId: string; count: number }
  | { type: 'dismissEpisode'; mediaId: string; episodeId: string }
  | { type: 'restoreDismissed'; mediaId: string }
  | { type: 'snooze'; mediaId: string; until: string | null };

import type { Media, WatchProgress } from './types';

/** Presentation only: never changes logged counts or milestone inputs. */
export function progressPresentation(media: Media, progress: WatchProgress) {
  if (progress.status === 'completed') return {
    percent: 100,
    label: media.kind !== 'movie' && progress.episodesWatched > 0
      ? `Finished · ${progress.episodesWatched}${media.totalEpisodes ? ` / ${media.totalEpisodes}` : ''} episodes`
      : 'Finished',
  };
  if (media.kind === 'movie') return {
    percent: media.runtimeMinutes && media.runtimeMinutes > 0
      ? Math.min(100, progress.positionMinutes / media.runtimeMinutes * 100) : null,
    label: progress.positionMinutes > 0 ? `Paused at ${progress.positionMinutes} min` : 'Not started',
  };
  return {
    percent: media.totalEpisodes && media.totalEpisodes > 0
      ? Math.min(100, progress.episodesWatched / media.totalEpisodes * 100) : null,
    label: `${progress.episodesWatched}${media.totalEpisodes ? ` / ${media.totalEpisodes}` : ''} episodes`,
  };
}

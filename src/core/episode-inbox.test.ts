import { describe, expect, it } from 'vitest';
import { emptyTracking, episodeInboxPreview, episodeTiming } from './episode-tracking';
import type { TrackedEpisode } from './episode-types';

const now = Date.parse('2026-11-10T12:00:00Z');
const at = (number: number, timestamp?: string): TrackedEpisode => ({
  id: `tvmaze:episode:${number}`,
  season: 1,
  number,
  title: `Episode ${number}`,
  ...(timestamp?.includes('T') ? { airstamp: timestamp } : timestamp ? { airdate: timestamp } : {}),
});
const trackingWith = (episodes: TrackedEpisode[]) => ({
  ...emptyTracking(new Date(now).toISOString()),
  episodes,
});

describe('episode inbox preview', () => {
  it('shows tomorrow before six older cached episodes and caps the preview', () => {
    const older = [1, 2, 3, 4, 5, 6].map((n) => at(n, `2026-11-0${n}T15:00:00Z`));
    const tracking = trackingWith([...older, at(7, '2026-11-11T15:00:00Z')]);
    const preview = episodeInboxPreview(tracking, now);
    expect(preview.upcoming.map((episode) => episode.number)).toEqual([7]);
    expect(preview.recent.map((episode) => episode.number)).toEqual([6, 5, 4, 3]);
    expect(preview.hasMore).toBe(true);
    expect(tracking.episodes.map((episode) => episode.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('orders forthcoming times and dates without marking a date-only episode as aired today', () => {
    const today = at(4, '2026-11-10');
    const tracking = trackingWith([
      at(5, '2026-11-09T22:00:00Z'),
      at(2, '2026-11-11'),
      at(3, '2026-11-12T10:00:00Z'),
      today,
      at(1, '2026-11-11T23:00:00Z'),
    ]);
    const preview = episodeInboxPreview(tracking, now);
    expect(preview.upcoming.map((episode) => episode.number)).toEqual([4, 1, 2, 3]);
    expect(preview.recent.map((episode) => episode.number)).toEqual([5]);
    expect(episodeTiming(today, now)).toBe('unknown');
    expect(preview.upcoming[0].airstamp).toBeUndefined();
    expect(preview.hasMore).toBe(false);
  });

  it('ignores dismissed and originally watched or skipped episodes, preserving the undated count', () => {
    const watched = at(1, '2026-11-11');
    const skipped = at(2, '2026-11-12');
    const hidden = at(3, '2026-11-13');
    const unannounced = at(4);
    const dismissedWithoutDate = at(5);
    const outOfWindow = at(6, '2026-10-01');
    const tracking = trackingWith([
      watched,
      skipped,
      hidden,
      unannounced,
      dismissedWithoutDate,
      outOfWindow,
    ]);
    tracking.dismissed = [hidden.id, dismissedWithoutDate.id];
    const marks = tracking.sessions[0].marks;
    marks[watched.id] = { episode: watched, status: 'watched', updatedAt: new Date(now).toISOString() };
    marks[skipped.id] = { episode: skipped, status: 'skipped', updatedAt: new Date(now).toISOString() };
    expect(episodeInboxPreview(tracking, now)).toEqual({
      upcoming: [],
      recent: [],
      unannounced: 1,
      hasMore: false,
    });
    expect(episodeInboxPreview(undefined, now)).toEqual({
      upcoming: [],
      recent: [],
      unannounced: 0,
      hasMore: false,
    });
  });
});

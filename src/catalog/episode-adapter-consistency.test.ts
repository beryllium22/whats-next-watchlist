import { afterEach, expect, it, vi } from 'vitest';
import type { Media } from '../core/types';
import { clearCatalogCache, getEpisodeSchedule, getMediaDetails } from './index';

const media: Media = {
  id: 'tvmaze:1',
  provider: 'tvmaze',
  providerId: '1',
  kind: 'tv',
  title: 'Show',
  description: '',
  genres: [],
};
const regular = { id: 10, season: 1, number: 1, name: '<b>Pilot</b>' };

function serve(episodes: unknown) {
  const fetch = vi.fn(
    async (url: string) =>
      new Response(
        JSON.stringify(
          url.includes('?embed=episodes')
            ? { id: 1, name: 'Show', _embedded: { episodes } }
            : episodes,
        ),
      ),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  clearCatalogCache();
  vi.unstubAllGlobals();
});

it('counts only regular episodes across seasons when the provider also supplies numbered specials', async () => {
  serve([
    regular,
    { id: '11', season: 1, number: 2, name: 'Bonus', type: 'significant_special' },
    { id: 12, season: 2, number: 1, name: 'Return' },
  ]);
  const schedule = await getEpisodeSchedule(media.id);
  const details = await getMediaDetails(media);
  expect(schedule[1]).toMatchObject({ id: 'tvmaze:episode:11', special: true, number: 2 });
  expect(details.episodes).toEqual(
    schedule
      .filter((episode) => !episode.special)
      .map(({ id, season, number, title }) => ({ id, season, number, title })),
  );
  expect(details.media).toMatchObject({ totalEpisodes: 2, totalSeasons: 2 });
});

it.each([
  ['missing identity', { season: 1, number: 2 }],
  ['invalid identity', { id: '01', season: 1, number: 2 }],
  ['duplicate identity', { ...regular, id: '10' }],
  ['missing season', { id: 11, number: 2 }],
  ['missing number', { id: 11, season: 1 }],
  ['fractional season', { id: 11, season: 1.5, number: 2 }],
  ['negative number', { id: 11, season: 1, number: -1 }],
  ['string number', { id: 11, season: 1, number: '2' }],
  ['unsafe number', { id: 11, season: 1, number: Number.MAX_SAFE_INTEGER + 1 }],
  ['null record', null],
])('rejects the same incomplete list on both paths: %s', async (_label, invalid) => {
  serve([regular, invalid]);
  await expect(getEpisodeSchedule(media.id)).rejects.toThrow(/incomplete or invalid/);
  await expect(getMediaDetails(media)).rejects.toThrow(/incomplete or invalid/);
});

it.each([
  ['non-list', {}],
  ['oversized list', Array.from({ length: 5_001 }, (_, i) => ({ ...regular, id: i + 1 }))],
])('rejects the same unsupported list on both paths: %s', async (_label, episodes) => {
  serve(episodes);
  await expect(getEpisodeSchedule(media.id)).rejects.toThrow(/episode list is missing or exceeds/);
  await expect(getMediaDetails(media)).rejects.toThrow(/episode list is missing or exceeds/);
});

it('uses the same bounded plain-text titles on both paths', async () => {
  serve([{ ...regular, name: `<b>${'A'.repeat(600)}</b>` }]);
  const schedule = await getEpisodeSchedule(media.id);
  const details = await getMediaDetails(media);
  expect(schedule[0].title).toHaveLength(500);
  expect(details.episodes[0].title).toBe(schedule[0].title);
});

it('preserves valid identities, special sentinels and unknown dates without inventing numbered progress', async () => {
  serve([
    { ...regular, id: '999999999999999', name: '', airdate: '2026-02-30', airstamp: '' },
    { id: 11, season: 0, number: 1, name: 'Season-zero special' },
    { id: 12, season: 1, number: null, name: '', airdate: null },
    { id: 13, season: 1, number: 0, name: 'Unnumbered' },
    { id: 14, season: 2, number: 1, name: 'Return', airdate: '2026-11-02', airstamp: null },
  ]);
  const schedule = await getEpisodeSchedule(media.id);
  const details = await getMediaDetails(media);
  expect(schedule[0]).toEqual({
    id: 'tvmaze:episode:999999999999999',
    season: 1,
    number: 1,
    title: 'Episode 1',
    special: false,
  });
  expect(schedule[2]).toEqual({
    id: 'tvmaze:episode:12',
    season: 1,
    number: 0,
    title: 'Episode ?',
    special: true,
  });
  expect(schedule.slice(1, 4).every((episode) => episode.special)).toBe(true);
  expect(schedule[4]).toMatchObject({ airdate: '2026-11-02' });
  expect(schedule[4]).not.toHaveProperty('airstamp');
  expect(details.episodes.map((episode) => episode.id)).toEqual([
    'tvmaze:episode:999999999999999',
    'tvmaze:episode:14',
  ]);
  expect(details.media).toMatchObject({ totalEpisodes: 2, totalSeasons: 2 });
});

it.each([
  ['empty', []],
  ['special-only', [{ id: 11, season: 0, number: null }]],
])('keeps unknown regular totals unknown for an %s list', async (_label, episodes) => {
  serve(episodes);
  const schedule = await getEpisodeSchedule(media.id);
  const details = await getMediaDetails({ ...media, totalEpisodes: 8, totalSeasons: 3 });
  expect(schedule).toHaveLength(episodes.length);
  expect(details.episodes).toEqual([]);
  expect(details.media).not.toHaveProperty('totalEpisodes');
  expect(details.media).not.toHaveProperty('totalSeasons');
});

it('preserves prior known totals when the optional embedded episode data is absent', async () => {
  serve(undefined);
  const known = await getMediaDetails({ ...media, totalEpisodes: 8, totalSeasons: 3 });
  expect(known.episodes).toEqual([]);
  expect(known.media).toMatchObject({ totalEpisodes: 8, totalSeasons: 3 });
  const unknown = await getMediaDetails(media);
  expect(unknown.media).not.toHaveProperty('totalEpisodes');
  expect(unknown.media).not.toHaveProperty('totalSeasons');
});

it('accepts the supported 5,000-episode boundary without truncating either path', async () => {
  serve(Array.from({ length: 5_000 }, (_, i) => ({ ...regular, id: i + 1, number: i + 1 })));
  const schedule = await getEpisodeSchedule(media.id);
  const details = await getMediaDetails(media);
  expect(schedule).toHaveLength(5_000);
  expect(details.episodes).toHaveLength(5_000);
  expect(details.media).toMatchObject({ totalEpisodes: 5_000, totalSeasons: 1 });
});

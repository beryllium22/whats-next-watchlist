import { afterEach, expect, it, vi } from 'vitest';
import { clearCatalogCache, getEpisodeSchedule } from './index';
const episode = {
  id: 10,
  season: 1,
  number: 1,
  name: '<b>Title</b>',
  airdate: '2026-10-30',
  airstamp: '2026-10-30T23:00:00Z',
};
afterEach(() => {
  clearCatalogCache();
  vi.unstubAllGlobals();
});
it('fetches public TVmaze specials and preserves unknown dates and unnumbered specials', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(
        JSON.stringify([
          episode,
          { id: 11, season: 0, number: null, name: 'Special', airdate: '', airstamp: null },
        ]),
      ),
    );
  vi.stubGlobal('fetch', fetch);
  const result = await getEpisodeSchedule('tvmaze:1');
  expect(fetch.mock.calls[0][0]).toBe('https://api.tvmaze.com/shows/1/episodes?specials=1');
  expect(fetch.mock.calls[0][1].credentials).toBe('omit');
  expect(result[0]).toMatchObject({
    title: 'Title',
    airdate: '2026-10-30',
    airstamp: '2026-10-30T23:00:00Z',
  });
  expect(result[1]).toEqual({
    id: 'tvmaze:episode:11',
    season: 0,
    number: 0,
    title: 'Special',
    special: true,
  });
});
it('explicit refresh does not reuse a stale app cache and never accepts partial malformed lists', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(JSON.stringify([episode])))
    .mockResolvedValueOnce(new Response(JSON.stringify([episode, { id: null }])));
  vi.stubGlobal('fetch', fetch);
  await getEpisodeSchedule('tvmaze:1');
  await expect(getEpisodeSchedule('tvmaze:1')).rejects.toThrow(/incomplete or invalid/);
  expect(fetch).toHaveBeenCalledTimes(2);
});
it('rejects unsupported identity and cancellation before touching the network', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await expect(getEpisodeSchedule('https://evil.example')).rejects.toThrow(/saved TVmaze/);
  await expect(getEpisodeSchedule('tvmaze:1', AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(fetch).not.toHaveBeenCalled();
});

import { compareCatalog } from '../core/catalog-order';
import { appendCatalog } from '../core/catalog-browsing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Media } from '../core/types';
import {
  CatalogError,
  clearCatalogCache,
  getMediaDetails,
  isSafeImageUrl,
  safeExternalUrl,
  sanitizeText,
  searchCatalog,
} from './index';
import type { CatalogOptions } from './index';

const options: CatalogOptions = {
  source: 'tvmaze',
  kind: 'all',
  query: '',
  sort: 'popular',
  page: 0,
};
const show = (id = 1, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Show ${id}`,
  summary: '<p>A good <b>story</b>.</p>',
  genres: ['Drama'],
  rating: { average: 8 },
  image: { medium: `https://static.tvmaze.com/uploads/images/medium_portrait/1/${id}.jpg` },
  premiered: '2020-02-01',
  weight: 50,
  externals: { imdb: 'tt1234567', thetvdb: 100 },
  ...extra,
});
const baseMedia: Media = {
  id: 'tvmaze:1',
  provider: 'tvmaze',
  providerId: '1',
  kind: 'tv',
  title: 'Show 1',
  description: '',
  genres: [],
};
const response = (body: unknown, status = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

beforeEach(() => {
  clearCatalogCache();
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('catalog response boundaries', () => {
  it('renders descriptions as plain text and removes hostile tags and encoded scripts', () => {
    expect(
      sanitizeText(
        '<p>Hello &amp; welcome.</p><script>alert(1)</script><img src=x onerror=evil()>',
      ),
    ).toBe('Hello & welcome.');
    expect(sanitizeText('&lt;script&gt;danger()&lt;/script&gt;Safe &#x1F31F;')).toBe('Safe 🌟');
    expect(sanitizeText(null)).toBe('');
    expect(sanitizeText('Before<style>body{display:none}</style>after')).toBe('Beforeafter');
  });

  it('accepts only HTTPS provider artwork and never credentials or lookalike hosts', () => {
    expect(isSafeImageUrl('https://static.tvmaze.com/uploads/images/medium_portrait/1/1.jpg')).toBe(
      true,
    );
    expect(isSafeImageUrl('https://image.tmdb.org/t/p/w500/abc.jpg')).toBe(true);
    for (const url of [
      'javascript:alert(1)',
      'http://image.tmdb.org/t/p/w500/x.jpg',
      'https://image.tmdb.org.evil.example/t/p/w500/x.jpg',
      'https://user:password@image.tmdb.org/t/p/w500/x.jpg',
      'https://other.example/image.jpg',
    ]) {
      expect(isSafeImageUrl(url)).toBe(false);
    }
    expect(safeExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeExternalUrl('https://user:secret@example.org/')).toBeUndefined();
    expect(safeExternalUrl('https://example.org/\nfoo')).toBeUndefined();
    expect(safeExternalUrl('https://example.org/path')).toBe('https://example.org/path');
  });

  it('normalizes missing ratings/images/counts without inventing them and ignores response URLs', async () => {
    vi.mocked(fetch).mockResolvedValue(
      response([
        show(1, {
          rating: { average: null },
          image: { medium: 'javascript:alert(1)' },
          url: 'https://evil.example/',
          externals: { imdb: 'invalid', thetvdb: null },
        }),
      ]),
    );
    const result = await searchCatalog(options);
    expect(result.items[0]).toMatchObject({
      id: 'tvmaze:1',
      providerId: '1',
      description: 'A good story.',
      sourceUrl: 'https://www.tvmaze.com/shows/1',
    });
    expect(result.items[0]).not.toHaveProperty('rating');
    expect(result.items[0]).not.toHaveProperty('imageUrl');
    expect(result.items[0]).not.toHaveProperty('totalEpisodes');
    expect(result.items[0]).not.toHaveProperty('externalIds');
  });

  it('rejects malformed successful responses instead of presenting a fake empty catalog', async () => {
    vi.mocked(fetch).mockResolvedValue(response({ unexpected: true }));
    await expect(searchCatalog(options)).rejects.toThrow('unexpected catalog response');
  });
});

describe('TVmaze catalog traversal', () => {
  it('does not treat a short or empty ID-based page as the end', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(response([show()]))
      .mockResolvedValueOnce(response([]));
    expect((await searchCatalog(options)).nextPage).toBe(1);
    expect((await searchCatalog({ ...options, page: 1 })).nextPage).toBe(2);
  });

  it('treats only an index 404 as the end and surfaces rate limiting', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({}, 404));
    expect(await searchCatalog(options)).toMatchObject({ items: [], nextPage: null });
    vi.mocked(fetch).mockResolvedValueOnce(response({}, 429, { 'Retry-After': '12' }));
    await expect(searchCatalog({ ...options, page: 1 })).rejects.toMatchObject({
      status: 429,
      message: expect.stringContaining('12 seconds'),
    });
    // Honor the server cooldown without making another request.
    await expect(searchCatalog({ ...options, page: 2 })).rejects.toBeInstanceOf(CatalogError);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('scans at most five anime pages and returns the real next provider page', async () => {
    vi.mocked(fetch).mockImplementation(async () => response([show()]));
    const result = await searchCatalog({ ...options, kind: 'anime', page: 3 });
    expect(result.items).toHaveLength(0);
    expect(result.nextPage).toBe(8);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(vi.mocked(fetch).mock.calls.map((call) => call[0])).toEqual([
      'https://api.tvmaze.com/shows?page=3',
      'https://api.tvmaze.com/shows?page=4',
      'https://api.tvmaze.com/shows?page=5',
      'https://api.tvmaze.com/shows?page=6',
      'https://api.tvmaze.com/shows?page=7',
    ]);
  });

  it('uses the explicit Anime genre and stops scanning when enough matches arrive', async () => {
    vi.mocked(fetch).mockResolvedValue(
      response([
        ...Array.from({ length: 20 }, (_, i) => show(i + 1, { genres: ['Anime'] })),
        show(99, { type: 'Animation', language: 'Japanese', genres: ['Comedy'] }),
      ]),
    );
    const result = await searchCatalog({ ...options, kind: 'anime' });
    expect(result.items).toHaveLength(20);
    expect(result.items.every((item) => item.kind === 'anime')).toBe(true);
    expect(result.nextPage).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('encodes fuzzy title search, filters anime, and states the local sort scope', async () => {
    vi.mocked(fetch).mockResolvedValue(
      response([
        { score: 1, show: show(1, { genres: ['Anime'], name: 'Anime' }) },
        { score: 0.9, show: show(2) },
      ]),
    );
    const result = await searchCatalog({ ...options, kind: 'anime', query: 'A&B / fun' });
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('q=A%26B+%2F+fun');
    expect(result.items.map((item) => item.id)).toEqual(['tvmaze:1']);
    expect(result.nextPage).toBeNull();
    expect(result.notice).toContain('these matching results');
  });

  it('preserves search relevance for Best match instead of substituting popularity', async () => {
    vi.mocked(fetch).mockResolvedValue(
      response([
        { score: 0.99, show: show(1, { weight: 1 }) },
        { score: 0.2, show: show(2, { weight: 100 }) },
      ]),
    );
    const result = await searchCatalog({ ...options, query: 'Exact title', sort: 'popular' });
    expect(result.items.map((item) => item.id)).toEqual(['tvmaze:1', 'tvmaze:2']);
  });

  it('preserves provider index order for Catalog order', async () => {
    vi.mocked(fetch).mockResolvedValue(
      response([show(1, { weight: 1 }), show(2, { weight: 100 })]),
    );
    expect((await searchCatalog(options)).items.map((item) => item.id)).toEqual([
      'tvmaze:1',
      'tvmaze:2',
    ]);
  });

  it('loads episode mapping on demand and leaves unknown totals undefined', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        response(
          show(1, {
            _embedded: {
              episodes: [
                { id: 10, season: 1, number: 1, name: '<b>Pilot</b>' },
                { id: 20, season: 2, number: 1, name: 'Return' },
              ],
            },
          }),
        ),
      )
      .mockResolvedValueOnce(response(show(2)));
    const detailed = await getMediaDetails(baseMedia);
    expect(detailed.media).toMatchObject({ totalEpisodes: 2, totalSeasons: 2 });
    expect(detailed.episodes).toEqual([
      { id: 'tvmaze:episode:10', season: 1, number: 1, title: 'Pilot' },
      { id: 'tvmaze:episode:20', season: 2, number: 1, title: 'Return' },
    ]);
    const unknown = await getMediaDetails({ ...baseMedia, id: 'tvmaze:2', providerId: '2' });
    expect(unknown.media.totalEpisodes).toBeUndefined();
    expect(unknown.episodes).toEqual([]);
  });

  it('does not count unnumbered or special episodes in the catalog total', async () => {
    vi.mocked(fetch).mockResolvedValue(
      response(
        show(1, {
          _embedded: {
            episodes: [
              { id: 10, season: 1, number: 1, name: 'Pilot' },
              { id: 11, season: 0, number: null, name: 'Unaired special' },
              { id: 12, season: 1, number: 2, name: 'Next' },
            ],
          },
        }),
      ),
    );
    const detailed = await getMediaDetails(baseMedia);
    expect(detailed.episodes.map((episode) => episode.title)).toEqual(['Pilot', 'Next']);
    expect(detailed.media.totalEpisodes).toBe(2);
  });

  it('does not swallow an individual title 404', async () => {
    vi.mocked(fetch).mockResolvedValue(response({}, 404));
    await expect(getMediaDetails(baseMedia)).rejects.toMatchObject({ status: 404 });
  });
});

describe('request lifetimes and caching', () => {
  it('reuses a cached response and refreshes it after the bounded TTL', async () => {
    vi.useFakeTimers();
    vi.mocked(fetch).mockResolvedValue(response([show()]));
    await searchCatalog(options);
    await searchCatalog(options);
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(11 * 60 * 1000);
    vi.mocked(fetch).mockResolvedValue(response([show(2)]));
    expect((await searchCatalog(options)).items[0].id).toBe('tvmaze:2');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects already aborted requests before consulting a cache or starting fetch', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(searchCatalog({ ...options, signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('deduplicates in-flight requests without one caller cancelling the other', async () => {
    let finish!: (response: Response) => void;
    vi.mocked(fetch).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const firstController = new AbortController();
    const first = searchCatalog({ ...options, signal: firstController.signal });
    const firstRejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const second = searchCatalog(options);
    firstController.abort();
    expect((vi.mocked(fetch).mock.calls[0][1]?.signal as AbortSignal).aborted).toBe(false);
    finish(response([show()]));
    await firstRejected;
    expect((await second).items[0].id).toBe('tvmaze:1');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not let an abandoned in-flight request poison a later search', async () => {
    let finishOld!: (response: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        }),
    );
    const controller = new AbortController();
    const old = searchCatalog({ ...options, signal: controller.signal });
    const oldRejected = expect(old).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await oldRejected;
    vi.mocked(fetch).mockResolvedValueOnce(response([show(2)]));
    expect((await searchCatalog(options)).items[0].id).toBe('tvmaze:2');
    finishOld(response([show(1)]));
    await Promise.resolve();
    await Promise.resolve();
    expect((await searchCatalog(options)).items[0].id).toBe('tvmaze:2');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('cancels old credential requests on cache invalidation without joining them again', async () => {
    let finishOld!: (response: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        }),
    );
    const tmdbOptions: CatalogOptions = {
      ...options,
      source: 'tmdb',
      kind: 'tv',
      token: 'old-token',
    };
    const first = searchCatalog(tmdbOptions);
    const second = searchCatalog(tmdbOptions);
    const firstRejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const secondRejected = expect(second).rejects.toMatchObject({ name: 'AbortError' });
    clearCatalogCache();
    await Promise.all([firstRejected, secondRejected]);
    expect((vi.mocked(fetch).mock.calls[0][1]?.signal as AbortSignal).aborted).toBe(true);
    vi.mocked(fetch).mockResolvedValueOnce(
      response({ results: [{ id: 2, name: 'New title' }], total_pages: 1 }),
    );
    expect((await searchCatalog({ ...tmdbOptions, token: 'new-token' })).items[0].id).toBe(
      'tmdb:tv:2',
    );
    expect(vi.mocked(fetch).mock.calls[1][1]?.headers).toMatchObject({
      Authorization: 'Bearer new-token',
    });
    finishOld(response({ results: [{ id: 1, name: 'Old title' }], total_pages: 1 }));
    await Promise.resolve();
    await Promise.resolve();
    expect((await searchCatalog({ ...tmdbOptions, token: 'new-token' })).items[0].id).toBe(
      'tmdb:tv:2',
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('turns connection failures into useful errors without exposing fetch details', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('sensitive internal transport detail'));
    await expect(searchCatalog(options)).rejects.toThrow('Your saved lists are still available');
  });

  it('times out stalled requests and offers a retry without deleting saved data', async () => {
    vi.useFakeTimers();
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
    );
    const pending = searchCatalog(options);
    const rejected = expect(pending).rejects.toThrow('took too long');
    await vi.advanceTimersByTimeAsync(15_001);
    await rejected;
  });
});

describe('optional TMDB catalog', () => {
  const tmdb = {
    ...options,
    source: 'tmdb' as const,
    kind: 'tv' as const,
    token: 'user-session-token',
  };
  const tmdbShow = {
    id: 42,
    name: 'TV title',
    title: 'Movie title',
    genre_ids: [18],
    original_language: 'en',
    overview: 'Description',
    poster_path: '/poster.jpg',
    vote_average: 8.5,
    vote_count: 123,
  };

  it('makes no request without a user token and never sends it in a URL', async () => {
    await expect(searchCatalog({ ...tmdb, token: undefined })).rejects.toThrow(
      'API Read Access Token',
    );
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValue(response({ results: [tmdbShow], total_pages: 2 }));
    const result = await searchCatalog(tmdb);
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).not.toContain(tmdb.token);
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${tmdb.token}` });
    expect(init?.credentials).toBe('omit');
    expect(result.items[0]).toMatchObject({ id: 'tmdb:tv:42', rating: 8.5 });
    expect(result.nextPage).toBe(1);
  });

  it('does not use optional TMDB credentials for any TVmaze request', async () => {
    vi.mocked(fetch).mockResolvedValue(response([show()]));
    await searchCatalog({ ...options, token: 'secret-that-belongs-only-to-tmdb' });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toContain('https://api.tvmaze.com/');
    expect(init?.headers).not.toHaveProperty('Authorization');
    expect(String(url)).not.toContain('secret-that-belongs-only-to-tmdb');
  });

  it('keeps movie and TV IDs distinct even when provider numbers are equal', async () => {
    vi.mocked(fetch).mockImplementation(async () =>
      response({ results: [tmdbShow], total_pages: 1 }),
    );
    const result = await searchCatalog({ ...tmdb, kind: 'all' });
    expect(result.items.map((item) => item.id).sort()).toEqual(['tmdb:movie:42', 'tmdb:tv:42']);
    expect(result.notice).toContain('loaded results');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('uses global discover sorts but clearly labels Japanese-animation coverage', async () => {
    vi.mocked(fetch).mockResolvedValue(
      response({
        results: [{ ...tmdbShow, genre_ids: [16], original_language: 'ja' }],
        total_pages: 1,
      }),
    );
    const result = await searchCatalog({ ...tmdb, kind: 'anime', sort: 'rating' });
    const url = new URL(String(vi.mocked(fetch).mock.calls[0][0]));
    expect(url.searchParams.get('with_genres')).toBe('16');
    expect(url.searchParams.get('with_original_language')).toBe('ja');
    expect(url.searchParams.get('vote_count.gte')).toBe('100');
    expect(result.items[0].kind).toBe('anime');
    expect(result.notice).toContain('does not cover every anime');
  });

  it('does not send unsupported discovery filters to text search', async () => {
    vi.mocked(fetch).mockResolvedValue(response({ results: [tmdbShow], total_pages: 2 }));
    const result = await searchCatalog({ ...tmdb, query: 'Hello', sort: 'rating' });
    const url = new URL(String(vi.mocked(fetch).mock.calls[0][0]));
    expect(url.pathname).toBe('/3/search/tv');
    expect(url.searchParams.has('sort_by')).toBe(false);
    expect(url.searchParams.has('vote_count.gte')).toBe(false);
    expect(result.notice).toContain('loaded results');
  });

  it('enriches verified external IDs and keeps unknown episode totals unknown', async () => {
    vi.mocked(fetch).mockResolvedValue(
      response({
        ...tmdbShow,
        number_of_episodes: null,
        number_of_seasons: null,
        external_ids: { imdb_id: 'tt1234567', tvdb_id: 321 },
      }),
    );
    const result = await getMediaDetails(
      { ...baseMedia, provider: 'tmdb', providerId: '42', id: 'tmdb:tv:42' },
      { token: tmdb.token },
    );
    expect(result.media.externalIds).toEqual({ imdb: 'tt1234567', tvdb: '321' });
    expect(result.media).not.toHaveProperty('totalEpisodes');
    expect(result.media).not.toHaveProperty('totalSeasons');
    expect(result.episodes).toEqual([]);
  });

  it('does not render an unrated title as a zero-star rating or use hostile poster paths', async () => {
    vi.mocked(fetch).mockResolvedValue(
      response({
        results: [
          { ...tmdbShow, vote_count: 0, vote_average: 0, poster_path: '//evil.example/steal.jpg' },
        ],
        total_pages: 1,
      }),
    );
    const result = await searchCatalog(tmdb);
    expect(result.items[0]).not.toHaveProperty('rating');
    expect(result.items[0]).not.toHaveProperty('imageUrl');
  });
});


describe('merged provider ranking', () => {
  it('preserves full date ordering across provider pages and cached responses', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(response([show(1, { premiered: '2026-01-01', name: 'Story 10' })]))
      .mockResolvedValueOnce(response([show(2, { premiered: '2026-12-01', name: 'Story 2' })]));
    const first = await searchCatalog({ ...options, sort: 'newest' });
    const second = await searchCatalog({ ...options, sort: 'newest', page: 1 });
    const cached = await searchCatalog({ ...options, sort: 'newest', page: 1 });
    const combined = appendCatalog(appendCatalog(first.items, second.items), cached.items);
    expect(combined.sort((a, b) => compareCatalog(a, b, 'newest')).map((m) => m.id)).toEqual(['tvmaze:2', 'tvmaze:1']);
    expect(combined.sort((a, b) => compareCatalog(a, b, 'title')).map((m) => m.id)).toEqual(['tvmaze:2', 'tvmaze:1']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

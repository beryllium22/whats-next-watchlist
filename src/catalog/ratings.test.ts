import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRatingsClient, isImdbId, parseRatings } from './ratings';
const id = 'tt1234567';
const body = {
  Response: 'True',
  imdbID: id,
  imdbRating: '8.3',
  imdbVotes: '123,456',
  Metascore: '75',
  Ratings: [{ Source: 'Rotten Tomatoes', Value: '92%' }],
};
const response = (data: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers });
beforeEach(() => vi.stubGlobal('fetch', vi.fn()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe('external score normalization', () => {
  it('keeps distinct source scales, votes and only expected metadata', () => {
    const result = parseRatings(body, id);
    expect(result.ratings).toEqual([
      { source: 'IMDb', value: 8.3, scale: 10, votes: 123456 },
      { source: 'Rotten Tomatoes', value: 92, scale: 100 },
      { source: 'Metacritic', value: 75, scale: 100 },
    ]);
    expect(Object.keys(result)).toEqual(['imdbId', 'ratings', 'fetchedAt']);
  });
  it('does not turn unknown or malformed scores into zero', () => {
    for (const value of ['N/A', '', '-1', '101', 'NaN', '1e1', '8/10', '<script>']) {
      expect(
        parseRatings({ ...body, imdbRating: value, Metascore: value, Ratings: [] }, id).ratings,
      ).toEqual([]);
    }
    expect(
      parseRatings({ ...body, imdbRating: '0', Metascore: '0', Ratings: [] }, id).ratings.map(
        (r) => r.value,
      ),
    ).toEqual([0, 0]);
  });
  it('rejects mismatched identity and untrusted IDs', () => {
    expect(() => parseRatings({ ...body, imdbID: 'tt7654321' }, id)).toThrow('different title');
    expect(() => parseRatings(body, 'bad')).toThrow('different title');
    for (const bad of ['tt123', 'tt1234567/path', ' tt1234567', null])
      expect(isImdbId(bad)).toBe(false);
  });
  it('omits malformed votes and out-of-range percentages', () => {
    expect(
      parseRatings(
        { ...body, imdbVotes: '1,23', Ratings: [{ Source: 'Rotten Tomatoes', Value: '101%' }] },
        id,
      ).ratings,
    ).toEqual([
      { source: 'IMDb', value: 8.3, scale: 10, votes: undefined },
      { source: 'Metacritic', value: 75, scale: 100 },
    ]);
  });
  it('never reflects arbitrary provider errors', () => {
    expect(() =>
      parseRatings({ Response: 'False', Error: 'https://www.omdbapi.com/?apikey=SECRET' }, id),
    ).toThrow('no ratings');
    expect(() => parseRatings({ Response: 'False', Error: 'Request limit reached!' }, id)).toThrow(
      'allowance',
    );
  });
});
describe('optional OMDb transport', () => {
  it('uses exact endpoint, no cache/cookies/referrer/redirect and does not return key', async () => {
    vi.mocked(fetch).mockResolvedValue(response(body));
    const result = await createRatingsClient()(id, 'testkey123', new AbortController().signal);
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(new URL(String(url)).origin).toBe('https://www.omdbapi.com');
    expect(new URL(String(url)).searchParams.get('i')).toBe(id);
    expect(options).toMatchObject({
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    expect(JSON.stringify(result)).not.toContain('testkey123');
  });
  it('validates key and ID before making any network request', async () => {
    const client = createRatingsClient();
    await expect(client(id, 'bad&key', new AbortController().signal)).rejects.toThrow('valid OMDb');
    await expect(client('bad', 'testkey123', new AbortController().signal)).rejects.toThrow(
      'IMDb ID',
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it('does not cache results or credentials', async () => {
    vi.mocked(fetch).mockResolvedValue(response(body));
    const client = createRatingsClient();
    await client(id, 'testkey123', new AbortController().signal);
    vi.mocked(fetch).mockResolvedValue(response(body));
    await client(id, 'otherkey123', new AbortController().signal);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('enforces bounded cooldown after rate limiting without automatically retrying', async () => {
    vi.useFakeTimers();
    vi.mocked(fetch).mockResolvedValue(response({}, 429, { 'Retry-After': '999999' }));
    const client = createRatingsClient();
    await expect(client(id, 'testkey123', new AbortController().signal)).rejects.toThrow(
      'slow down',
    );
    await expect(client(id, 'testkey123', new AbortController().signal)).rejects.toThrow(
      'slow down',
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300001);
    vi.mocked(fetch).mockResolvedValue(response(body));
    await expect(client(id, 'testkey123', new AbortController().signal)).resolves.toHaveProperty(
      'imdbId',
      id,
    );
  });
  it('bounds both declared and streamed response sizes', async () => {
    vi.mocked(fetch).mockResolvedValue(response(body, 200, { 'Content-Length': '1000000' }));
    await expect(
      createRatingsClient()(id, 'testkey123', new AbortController().signal),
    ).rejects.toThrow('large');
    vi.mocked(fetch).mockResolvedValue(response({ ...body, surplus: 'x'.repeat(70000) }));
    await expect(
      createRatingsClient()(id, 'testkey123', new AbortController().signal),
    ).rejects.toThrow('large');
  });
  it('does not leak URLs from fetch errors', async () => {
    vi.mocked(fetch).mockRejectedValue(
      new Error('Failed https://www.omdbapi.com/?apikey=testkey123'),
    );
    await expect(
      createRatingsClient()(id, 'testkey123', new AbortController().signal),
    ).rejects.toThrow('Could not reach OMDb');
  });
  it('cancels stale requests, including fetch implementations resolving after abort', async () => {
    let resolve!: (value: Response) => void;
    vi.mocked(fetch).mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const controller = new AbortController();
    const pending = createRatingsClient()(id, 'testkey123', controller.signal);
    controller.abort();
    resolve(response(body));
    await expect(pending).rejects.toHaveProperty('name', 'AbortError');
  });
  it('times out with a safe error', async () => {
    vi.useFakeTimers();
    vi.mocked(fetch).mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) =>
          options?.signal?.addEventListener('abort', () => reject(new Error('secret URL'))),
        ),
    );
    const pending = createRatingsClient()(id, 'testkey123', new AbortController().signal);
    const assertion = expect(pending).rejects.toThrow('too long');
    await vi.advanceTimersByTimeAsync(12001);
    await assertion;
  });
});

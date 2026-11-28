import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  getRatingSessionKey,
  loadSessionRatings,
  setRatingSessionKey,
  subscribeRatingSession,
} from './rating-session';
const response = () =>
  new Response(JSON.stringify({ Response: 'True', imdbID: 'tt1234567', imdbRating: '8' }));
beforeEach(() => {
  setRatingSessionKey('');
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  setRatingSessionKey('');
  vi.unstubAllGlobals();
});
it('keeps the key in a memory snapshot and notifies consumers on rotation and forget', () => {
  const listener = vi.fn();
  const unsubscribe = subscribeRatingSession(listener);
  setRatingSessionKey('firstkey');
  expect(getRatingSessionKey()).toBe('firstkey');
  setRatingSessionKey('firstkey');
  expect(listener).toHaveBeenCalledTimes(1);
  setRatingSessionKey('secondkey');
  setRatingSessionKey('');
  expect(listener).toHaveBeenCalledTimes(3);
  expect(getRatingSessionKey()).toBe('');
  unsubscribe();
  setRatingSessionKey('lastkey');
  expect(listener).toHaveBeenCalledTimes(3);
});
it('rotation aborts every in-flight request and future requests use only the new key', async () => {
  const resolvers: ((value: Response) => void)[] = [];
  const signals: AbortSignal[] = [];
  vi.mocked(fetch).mockImplementation((_url, options) => {
    signals.push(options!.signal!);
    return new Promise((resolve) => resolvers.push(resolve));
  });
  setRatingSessionKey('firstkey');
  const first = loadSessionRatings('tt1234567', new AbortController().signal);
  const second = loadSessionRatings('tt1234567', new AbortController().signal);
  setRatingSessionKey('secondkey');
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  resolvers.forEach((resolve) => resolve(response()));
  await expect(first).rejects.toHaveProperty('name', 'AbortError');
  await expect(second).rejects.toHaveProperty('name', 'AbortError');
  vi.mocked(fetch).mockResolvedValue(response());
  await loadSessionRatings('tt1234567', new AbortController().signal);
  expect(new URL(String(vi.mocked(fetch).mock.calls.at(-1)![0])).searchParams.get('apikey')).toBe(
    'secondkey',
  );
});
it('forget aborts requests and prevents new requests without a key', async () => {
  let resolve!: (value: Response) => void;
  vi.mocked(fetch).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  setRatingSessionKey('firstkey');
  const pending = loadSessionRatings('tt1234567', new AbortController().signal);
  setRatingSessionKey('');
  resolve(response());
  await expect(pending).rejects.toHaveProperty('name', 'AbortError');
  await expect(loadSessionRatings('tt1234567', new AbortController().signal)).rejects.toThrow(
    'valid OMDb',
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

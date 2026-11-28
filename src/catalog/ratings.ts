/** Optional, session-only enrichment. Never persist the key or provider response. */
export interface ExternalRating {
  source: 'IMDb' | 'Rotten Tomatoes' | 'Metacritic';
  value: number;
  scale: 10 | 100;
  votes?: number;
}
export interface RatingsResult {
  imdbId: string;
  ratings: ExternalRating[];
  fetchedAt: string;
}
export class RatingsError extends Error {}
export const isImdbId = (value: unknown): value is string =>
  typeof value === 'string' && /^tt\d{7,12}$/.test(value);
const MAX_BYTES = 64 * 1024;
function score(value: unknown, scale: number): number | undefined {
  if (typeof value !== 'string' || !/^\d{1,3}(?:\.\d{1,2})?$/.test(value)) return;
  const result = Number(value);
  return result >= 0 && result <= scale ? result : undefined;
}
function votes(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})$/.test(value)) return;
  const result = Number(value.replaceAll(',', ''));
  return Number.isSafeInteger(result) && result > 0 ? result : undefined;
}
export function parseRatings(body: unknown, expectedId: string): RatingsResult {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new RatingsError('OMDb returned an invalid response.');
  const data = body as Record<string, unknown>;
  if (data.Response !== 'True') {
    // Never echo remote errors: they may contain the request URL or credential.
    if (data.Error === 'Invalid API key!' || data.Error === 'No API key provided.')
      throw new RatingsError('OMDb did not accept this API key. Check that it has been activated.');
    if (data.Error === 'Request limit reached!')
      throw new RatingsError(
        'Your OMDb request allowance has been reached. Try again after your allowance resets.',
      );
    throw new RatingsError('OMDb has no ratings available for this title right now.');
  }
  if (!isImdbId(expectedId) || data.imdbID !== expectedId)
    throw new RatingsError('OMDb returned a different title. No ratings were used.');
  const ratings: ExternalRating[] = [];
  const imdb = score(data.imdbRating, 10);
  if (imdb !== undefined)
    ratings.push({ source: 'IMDb', value: imdb, scale: 10, votes: votes(data.imdbVotes) });
  const rows = Array.isArray(data.Ratings) ? data.Ratings.slice(0, 10) : [];
  const rotten = rows.find(
    (row) => row && typeof row === 'object' && row.Source === 'Rotten Tomatoes',
  );
  if (typeof rotten?.Value === 'string' && /^\d{1,3}%$/.test(rotten.Value)) {
    const value = score(rotten.Value.slice(0, -1), 100);
    if (value !== undefined) ratings.push({ source: 'Rotten Tomatoes', value, scale: 100 });
  }
  const meta = score(data.Metascore, 100);
  if (meta !== undefined) ratings.push({ source: 'Metacritic', value: meta, scale: 100 });
  return { imdbId: expectedId, ratings, fetchedAt: new Date().toISOString() };
}
async function boundedJson(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get('content-length'));
  if (declared > MAX_BYTES) throw new RatingsError('OMDb returned an unexpectedly large response.');
  if (!response.body) throw new RatingsError('OMDb returned an empty response.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new RatingsError('OMDb returned an unexpectedly large response.');
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
/** A session uses one client so the provider cooldown survives detail-panel changes. */
export function createRatingsClient() {
  let cooldownUntil = 0;
  return async (imdbId: string, apiKey: string, signal: AbortSignal): Promise<RatingsResult> => {
    if (!isImdbId(imdbId)) throw new RatingsError('This title has no verified IMDb ID.');
    if (!/^[A-Za-z0-9]{4,64}$/.test(apiKey)) throw new RatingsError('Enter a valid OMDb API key.');
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (Date.now() < cooldownUntil)
      throw new RatingsError('OMDb asked us to slow down. Please wait before retrying.');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12000);
    try {
      // OMDb requires the key in its HTTPS query. It may appear in network diagnostics.
      const url = new URL('https://www.omdbapi.com/');
      url.search = new URLSearchParams({ apikey: apiKey, i: imdbId, r: 'json' }).toString();
      const response = await fetch(url.href, {
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      if (response.status === 429) {
        const retry = response.headers.get('retry-after') ?? '';
        const seconds = /^\d+$/.test(retry)
          ? Number(retry)
          : (Date.parse(retry) - Date.now()) / 1000;
        cooldownUntil =
          Date.now() + Math.max(60, Math.min(Number.isFinite(seconds) ? seconds : 60, 300)) * 1000;
        throw new RatingsError('OMDb asked us to slow down. Please wait before retrying.');
      }
      if (response.status === 401 || response.status === 403)
        throw new RatingsError(
          'OMDb did not accept this API key. Check that it has been activated.',
        );
      if (!response.ok) throw new RatingsError('OMDb is unavailable right now. Try again later.');
      const result = parseRatings(await boundedJson(response), imdbId);
      if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      return result;
    } catch (error) {
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (timedOut) throw new RatingsError('OMDb took too long to respond. You can try again.');
      if (error instanceof RatingsError) throw error;
      throw new RatingsError('Could not reach OMDb. Check your connection and try again.');
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
  };
}

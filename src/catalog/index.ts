import { lowerInvariant } from '../core/text';
import type { Episode, Media } from '../core/types';
import { compareCatalog, rememberCatalogRank, validCatalogDate } from '../core/catalog-order';

export interface CatalogOptions {
  source: 'tvmaze' | 'tmdb';
  kind: 'all' | 'tv' | 'anime' | 'movie';
  query: string;
  sort: 'popular' | 'rating' | 'title' | 'newest' | 'trending';
  /** Zero based. TVmaze anime results may advance more than one provider page. */
  page: number;
  token?: string;
  signal?: AbortSignal;
}

export interface CatalogPage {
  items: Media[];
  nextPage: number | null;
  notice: string;
}

export interface DetailsOptions {
  token?: string;
  signal?: AbortSignal;
}

export class CatalogError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'CatalogError';
  }
}

type RecordValue = Record<string, unknown>;
type RankedMedia = { media: Media; popularity: number; date: string };
const TVMAZE = 'https://api.tvmaze.com';
const TMDB = 'https://api.themoviedb.org/3';
const CACHE_TTL = 10 * 60 * 1000;
const CACHE_LIMIT = 40;
const REQUEST_TIMEOUT = 15_000;
const cache = new Map<string, { expires: number; value: unknown }>();
const cooldowns = new Map<string, number>();
interface Flight {
  controller: AbortController;
  consumers: Set<symbol>;
  promise: Promise<unknown>;
  settled: boolean;
}
// Only public catalog URLs and response data are cached. No credentials, account
// endpoints, user information, or authorization headers are cache keys/values.
const flights = new Map<string, Flight>();

const record = (value: unknown): RecordValue =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as RecordValue)
    : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const string = (value: unknown): string => (typeof value === 'string' ? value : '');
const number = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const positiveInt = (value: unknown): number | undefined => {
  const n = number(value);
  return n !== undefined && Number.isSafeInteger(n) && n > 0 ? n : undefined;
};
const clean = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
const abortError = () => new DOMException('The request was cancelled.', 'AbortError');
const checkAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) throw abortError();
};

/** Plain text only. Render this as text, never as HTML. */
export function sanitizeText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const entities: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    ndash: '–',
    mdash: '—',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    hellip: '…',
    bull: '•',
    copy: '©',
    reg: '®',
    deg: '°',
  };
  let text = value.slice(0, 40_000);
  for (let pass = 0; pass < 2; pass += 1) {
    text = text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
      if (!entity.startsWith('#')) return entities[entity.toLowerCase()] ?? match;
      const code =
        entity[1]?.toLowerCase() === 'x'
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : '';
    });
    text = text
      .replace(/<!--[^]*?-->/g, '')
      .replace(/<(script|style|iframe|object)\b[^>]*>[^]*?<\/\1\s*>/gi, '')
      .replace(/<\/?(?:p|div|br|li|h[1-6])\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, '');
  }
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Validates a navigable HTTPS URL, not the trustworthiness of its destination. */
export function safeExternalUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u0020\u007f]/.test(value))
    return undefined;
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      (url.port && url.port !== '443')
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** Artwork is fetched only from the selected providers' official image hosts. */
export function isSafeImageUrl(value: unknown): value is string {
  const safe = safeExternalUrl(value);
  if (!safe) return false;
  const url = new URL(safe);
  return (
    (url.hostname === 'static.tvmaze.com' && url.pathname.startsWith('/uploads/images/')) ||
    (url.hostname === 'image.tmdb.org' && url.pathname.startsWith('/t/p/'))
  );
}

const imageUrl = (value: unknown): string | undefined =>
  isSafeImageUrl(value) ? value : undefined;
const numericId = (value: unknown): string | undefined => {
  const id = typeof value === 'number' ? String(positiveInt(value) ?? '') : string(value);
  return /^[1-9]\d{0,14}$/.test(id) ? id : undefined;
};
const imdbId = (value: unknown): string | undefined =>
  /^tt\d{7,12}$/.test(string(value)) ? string(value) : undefined;
const yearOf = (value: unknown): number | undefined => {
  const date = validCatalogDate(value);
  return date ? Number(date.slice(0, 4)) : undefined;
};
const scoreOf = (value: unknown): number | undefined => {
  const n = number(value);
  return n !== undefined && n >= 0 && n <= 10 ? n : undefined;
};

function cacheResponse(key: string, value: unknown): void {
  cache.delete(key);
  cache.set(key, { expires: Date.now() + CACHE_TTL, value });
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
}

/** Explicit retry can refresh a bad page without bypassing provider rate limits. */
export function invalidateCatalogResponses(): void {
  cache.clear();
}

export function clearCatalogCache(): void {
  cache.clear();
  cooldowns.clear();
  // Changing a token or disconnecting must not reuse a request authorized with
  // the previous token. Each subscriber receives AbortError independently.
  for (const flight of flights.values()) flight.controller.abort();
  flights.clear();
}

function retrySeconds(response: Response): number {
  const value = response.headers.get('Retry-After');
  if (value) {
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0)
      return Math.min(Math.max(Math.ceil(seconds), 1), 300);
    const date = Date.parse(value);
    if (Number.isFinite(date))
      return Math.min(Math.max(Math.ceil((date - Date.now()) / 1000), 1), 300);
  }
  return 10;
}

async function requestJson(url: string, signal: AbortSignal, token?: string): Promise<unknown> {
  checkAborted(signal);
  const provider = url.startsWith(TVMAZE) ? 'TVmaze' : 'TMDB';
  const origin = new URL(url).origin;
  const remaining = Math.ceil(((cooldowns.get(origin) ?? 0) - Date.now()) / 1000);
  if (remaining > 0)
    throw new CatalogError(`${provider} is busy. Try again in ${remaining} seconds.`, 429);
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT);
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: token
        ? { Accept: 'application/json', Authorization: `Bearer ${token}` }
        : { Accept: 'application/json' },
    });
    checkAborted(signal);
    if (timedOut) throw new CatalogError(`${provider} took too long to respond. Please try again.`);
    if (response.status === 429) {
      const seconds = retrySeconds(response);
      cooldowns.set(origin, Date.now() + seconds * 1000);
      throw new CatalogError(`${provider} is busy. Try again in ${seconds} seconds.`, 429);
    }
    if (response.status === 401 || response.status === 403) {
      throw new CatalogError(
        provider === 'TMDB'
          ? 'TMDB could not accept this token. Check your API Read Access Token in Settings.'
          : 'TVmaze is temporarily unavailable. Please try again later.',
        response.status,
      );
    }
    if (response.status === 404)
      throw new CatalogError('This catalog entry could not be found.', 404);
    if (!response.ok)
      throw new CatalogError(
        `${provider} is temporarily unavailable. Please try again.`,
        response.status,
      );
    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new CatalogError(`${provider} returned an unreadable response. Please try again.`);
    }
    checkAborted(signal);
    if (timedOut) throw new CatalogError(`${provider} took too long to respond. Please try again.`);
    return result;
  } catch (error) {
    if (signal.aborted) throw abortError();
    if (timedOut) throw new CatalogError(`${provider} took too long to respond. Please try again.`);
    if (error instanceof CatalogError) throw error;
    throw new CatalogError(
      `Cannot reach ${provider}. Check your connection and try again. Your saved lists are still available.`,
    );
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', onAbort);
  }
}

function joinFlight(flight: Flight, key: string, signal?: AbortSignal): Promise<unknown> {
  checkAborted(signal);
  const consumer = Symbol();
  flight.consumers.add(consumer);
  return new Promise((resolve, reject) => {
    let done = false;
    const cleanup = () => {
      flight.consumers.delete(consumer);
      signal?.removeEventListener('abort', onAbort);
      flight.controller.signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (done) return;
      done = true;
      cleanup();
      if (flight.consumers.size === 0 && !flight.settled) {
        flight.controller.abort();
        if (flights.get(key) === flight) flights.delete(key);
      }
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    flight.controller.signal.addEventListener('abort', onAbort, { once: true });
    flight.promise.then(
      (value) => {
        if (done) return;
        done = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (done) return;
        done = true;
        cleanup();
        reject(error);
      },
    );
    if (signal?.aborted || flight.controller.signal.aborted) onAbort();
  });
}

async function json(url: string, options: DetailsOptions = {}): Promise<unknown> {
  checkAborted(options.signal);
  // Cache only the two public catalog APIs. Never accept a response-provided URL.
  const parsed = new URL(url);
  if (!(
    parsed.origin === TVMAZE ||
    (parsed.origin === 'https://api.themoviedb.org' && parsed.pathname.startsWith('/3/'))
  )) {
    throw new CatalogError('This catalog source is not supported.');
  }
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) {
    cache.delete(url);
    cache.set(url, hit);
    return hit.value;
  }
  if (hit) cache.delete(url);
  let flight = flights.get(url);
  if (!flight || flight.controller.signal.aborted) {
    const controller = new AbortController();
    flight = { controller, consumers: new Set(), promise: Promise.resolve(), settled: false };
    const active = flight;
    active.promise = requestJson(url, controller.signal, options.token)
      .then((value) => {
        checkAborted(controller.signal);
        cacheResponse(url, value);
        return value;
      })
      .finally(() => {
        active.settled = true;
        if (flights.get(url) === active) flights.delete(url);
      });
    flights.set(url, active);
  }
  return joinFlight(flight, url, options.signal);
}

function tvmazeMedia(value: unknown): RankedMedia | undefined {
  const show = record(value);
  const id = numericId(show.id);
  if (!id) return undefined;
  const genres = list(show.genres).map(sanitizeText).filter(Boolean).slice(0, 30);
  const externals = record(show.externals);
  const externalIds = clean({ imdb: imdbId(externals.imdb), tvdb: numericId(externals.thetvdb) });
  const media: Media = clean({
    id: `tvmaze:${id}`,
    provider: 'tvmaze',
    providerId: id,
    kind: genres.includes('Anime') ? 'anime' : 'tv',
    showType: typeof show.type === 'string' ? sanitizeText(show.type).slice(0, 100) || undefined : undefined,
    title: sanitizeText(show.name) || 'Untitled show',
    description: sanitizeText(show.summary),
    imageUrl: imageUrl(record(show.image).medium) ?? imageUrl(record(show.image).original),
    sourceUrl: `https://www.tvmaze.com/shows/${id}`,
    year: yearOf(show.premiered),
    genres,
    rating: scoreOf(record(show.rating).average),
    runtimeMinutes: positiveInt(show.averageRuntime) ?? positiveInt(show.runtime),
    airingStatus: sanitizeText(show.status) || undefined,
    externalIds: Object.keys(externalIds).length ? externalIds : undefined,
  });
  rememberCatalogRank(media, show.premiered, number(show.weight) ?? 0);
  return { media, popularity: number(show.weight) ?? 0, date: string(show.premiered) };
}

const GENRES: Record<number, string> = {
  12: 'Adventure',
  14: 'Fantasy',
  16: 'Animation',
  18: 'Drama',
  27: 'Horror',
  28: 'Action',
  35: 'Comedy',
  36: 'History',
  37: 'Western',
  53: 'Thriller',
  80: 'Crime',
  99: 'Documentary',
  878: 'Science Fiction',
  9648: 'Mystery',
  10402: 'Music',
  10749: 'Romance',
  10751: 'Family',
  10752: 'War',
  10759: 'Action & Adventure',
  10762: 'Kids',
  10763: 'News',
  10764: 'Reality',
  10765: 'Sci-Fi & Fantasy',
  10766: 'Soap',
  10767: 'Talk',
  10768: 'War & Politics',
  10770: 'TV Movie',
};

function tmdbImage(value: unknown): string | undefined {
  const path = string(value);
  return /^\/[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp)$/.test(path)
    ? `https://image.tmdb.org/t/p/w500${path}`
    : undefined;
}

function tmdbMedia(value: unknown, type: 'tv' | 'movie'): RankedMedia | undefined {
  const show = record(value);
  const id = numericId(show.id);
  if (!id) return undefined;
  const genreIds = list(show.genre_ids)
    .map(number)
    .filter((id): id is number => id !== undefined);
  const detailedGenres = list(show.genres).map(record);
  const genres = detailedGenres.length
    ? detailedGenres.map((genre) => sanitizeText(genre.name)).filter(Boolean)
    : genreIds.map((genre) => GENRES[genre]).filter(Boolean);
  const japaneseAnimation =
    type === 'tv' &&
    string(show.original_language) === 'ja' &&
    (genreIds.includes(16) || detailedGenres.some((genre) => genre.id === 16));
  const externals = record(show.external_ids);
  const externalIds = clean({
    imdb: imdbId(externals.imdb_id) ?? imdbId(show.imdb_id),
    tvdb: numericId(externals.tvdb_id),
  });
  const ratingCount = positiveInt(show.vote_count);
  const date = string(type === 'tv' ? show.first_air_date : show.release_date);
  const media: Media = clean({
    id: `tmdb:${type}:${id}`,
    provider: 'tmdb',
    providerId: id,
    kind: type === 'movie' ? 'movie' : japaneseAnimation ? 'anime' : 'tv',
    title: sanitizeText(type === 'tv' ? show.name : show.title) || 'Untitled title',
    description: sanitizeText(show.overview),
    imageUrl: tmdbImage(show.poster_path),
    backdropUrl: tmdbImage(show.backdrop_path),
    sourceUrl: `https://www.themoviedb.org/${type}/${id}`,
    year: yearOf(date),
    genres,
    rating: ratingCount ? scoreOf(show.vote_average) : undefined,
    ratingCount,
    totalEpisodes: type === 'tv' ? positiveInt(show.number_of_episodes) : undefined,
    totalSeasons: type === 'tv' ? positiveInt(show.number_of_seasons) : undefined,
    runtimeMinutes:
      type === 'movie'
        ? positiveInt(show.runtime)
        : list(show.episode_run_time).map(positiveInt).find(Boolean),
    airingStatus: sanitizeText(show.status) || undefined,
    externalIds: Object.keys(externalIds).length ? externalIds : undefined,
  });
  rememberCatalogRank(media, date, number(show.popularity) ?? 0);
  return { media, popularity: number(show.popularity) ?? 0, date };
}

function sorted(items: RankedMedia[], sort: CatalogOptions['sort']): Media[] {
  return items.map((item) => item.media).sort((a, b) => compareCatalog(a, b, sort));
}

function pageNumber(page: number): number {
  return Number.isSafeInteger(page) && page >= 0 ? Math.min(page, 100_000) : 0;
}

async function tvmazeSearch(options: CatalogOptions): Promise<CatalogPage> {
  if (options.sort === 'trending') throw new CatalogError('Weekly trending is available from TMDB only. Choose another sort or switch catalogs.');
  if (options.kind === 'movie')
    throw new CatalogError(
      'Choose TMDB and add your API Read Access Token in Settings to discover movies.',
    );
  const query = options.query.trim().slice(0, 200);
  if (query) {
    const response = await json(`${TVMAZE}/search/shows?${new URLSearchParams({ q: query })}`, {
      signal: options.signal,
    });
    if (!Array.isArray(response))
      throw new CatalogError('TVmaze returned an unexpected search response. Please try again.');
    const items = response
      .map((item) => tvmazeMedia(record(item).show))
      .filter((item): item is RankedMedia => Boolean(item))
      .filter((item) => options.kind !== 'anime' || item.media.kind === 'anime');
    return {
      items:
        options.sort === 'popular' ? items.map((item) => item.media) : sorted(items, options.sort),
      nextPage: null,
      notice:
        'TVmaze title search · sorting applies to these matching results. Refine your search to find more.',
    };
  }
  let page = pageNumber(options.page);
  let ended = false;
  const items: RankedMedia[] = [];
  const seen = new Set<string>();
  let scanned = 0;
  const maximumPages = options.kind === 'anime' ? 5 : 1;
  while (scanned < maximumPages) {
    let response: unknown;
    try {
      response = await json(`${TVMAZE}/shows?page=${page}`, { signal: options.signal });
    } catch (error) {
      if (error instanceof CatalogError && error.status === 404) {
        ended = true;
        break;
      }
      throw error;
    }
    if (!Array.isArray(response))
      throw new CatalogError('TVmaze returned an unexpected catalog response. Please try again.');
    for (const value of response) {
      const item = tvmazeMedia(value);
      if (
        item &&
        !seen.has(item.media.id) &&
        (options.kind !== 'anime' || item.media.kind === 'anime')
      ) {
        seen.add(item.media.id);
        items.push(item);
      }
    }
    page += 1;
    scanned += 1;
    if (options.kind !== 'anime' || items.length >= 20) break;
  }
  const animeNote =
    options.kind === 'anime'
      ? `Anime tagged by TVmaze · ${scanned} catalog page${scanned === 1 ? '' : 's'} checked. `
      : '';
  return {
    items:
      options.sort === 'popular' ? items.map((item) => item.media) : sorted(items, options.sort),
    nextPage: ended ? null : page,
    notice: `${animeNote}Sorting applies to loaded results, not the whole catalog. Search by title or keep scrolling to explore.`,
  };
}

function requireToken(value?: string): string {
  const token = value?.trim();
  if (!token)
    throw new CatalogError(
      'Add your TMDB API Read Access Token in Settings to browse this catalog. It stays in this session.',
    );
  if (token.length > 4096 || /[\s\u0000-\u001f\u007f]/.test(token)) {
    throw new CatalogError(
      'Enter the TMDB API Read Access Token without spaces or the “Bearer” prefix.',
    );
  }
  return token;
}

/** Official trending endpoints advertise a day/week feed and language only.
 * Do not invent pagination or query/genre parameters. Preserve returned rank.
 * https://developer.themoviedb.org/reference/trending-all
 */
async function tmdbTrending(options: CatalogOptions, token: string): Promise<CatalogPage> {
  const type = options.kind === 'all' ? 'all' : options.kind === 'movie' ? 'movie' : 'tv';
  const query = lowerInvariant(options.query.trim().slice(0, 200));
  const scope = options.kind === 'anime'
    ? 'Japanese animated TV within TMDB’s weekly trending feed; this is not all anime. '
    : 'TMDB weekly trending, in provider rank order. ';
  const notice = `${scope}Only the returned feed is available here; title and category filters apply to that feed, not the whole catalog.`;
  if (pageNumber(options.page) > 0) return { items: [], nextPage: null, notice };
  const response = record(await json(`${TMDB}/trending/${type}/week?language=en-US`, { token, signal: options.signal }));
  if (!Array.isArray(response.results)) throw new CatalogError('TMDB returned an unexpected trending response. Please try again.');
  const items: Media[] = [];
  const seen = new Set<string>();
  for (const value of response.results) {
    const entry = record(value);
    // The mixed feed also contains people. They are not watchable titles.
    const mediaType = type === 'all' ? entry.media_type : type;
    if ((mediaType !== 'tv' && mediaType !== 'movie') || entry.adult === true) continue;
    const item = tmdbMedia(entry, mediaType)?.media;
    if (!item || seen.has(item.id) || (options.kind === 'anime' && item.kind !== 'anime')) continue;
    if (query && !lowerInvariant(item.title).includes(query)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return { items, nextPage: null, notice };
}

async function tmdbSearch(options: CatalogOptions): Promise<CatalogPage> {
  const token = requireToken(options.token);
  if (options.sort === 'trending') return tmdbTrending(options, token);
  const sort = options.sort;
  const query = options.query.trim().slice(0, 200);
  const page = pageNumber(options.page);
  if (page >= 500)
    return {
      items: [],
      nextPage: null,
      notice: 'TMDB limits discovery to 500 pages. Refine your search to continue.',
    };
  const types: ('tv' | 'movie')[] =
    options.kind === 'all' ? ['tv', 'movie'] : [options.kind === 'movie' ? 'movie' : 'tv'];
  const pages = await Promise.all(
    types.map(async (type) => {
      const params = new URLSearchParams({
        page: String(page + 1),
        include_adult: 'false',
        language: 'en-US',
      });
      if (query) params.set('query', query);
      else {
        const sorts = {
          popular: 'popularity.desc',
          rating: 'vote_average.desc',
          title: type === 'tv' ? 'name.asc' : 'title.asc',
          newest: type === 'tv' ? 'first_air_date.desc' : 'primary_release_date.desc',
        };
        params.set('sort_by', sorts[sort]);
        if (options.sort === 'rating') params.set('vote_count.gte', '100');
        if (options.kind === 'anime') {
          params.set('with_genres', '16');
          params.set('with_original_language', 'ja');
        }
      }
      const response = record(
        await json(`${TMDB}/${query ? 'search' : 'discover'}/${type}?${params}`, {
          token,
          signal: options.signal,
        }),
      );
      if (!Array.isArray(response.results))
        throw new CatalogError('TMDB returned an unexpected catalog response. Please try again.');
      const items = response.results
        .map((value) => tmdbMedia(value, type))
        .filter((item): item is RankedMedia => Boolean(item))
        .filter((item) => options.kind !== 'anime' || item.media.kind === 'anime');
      const totalPages = positiveInt(response.total_pages) ?? 0;
      return { items, hasNext: page + 1 < Math.min(totalPages, 500) };
    }),
  );
  const prefix =
    options.kind === 'anime'
      ? 'Japanese animated TV from TMDB; this does not cover every anime. '
      : '';
  const scope =
    query || types.length > 1
      ? 'Sorting applies to loaded results, not the whole catalog.'
      : 'Sorted across TMDB’s matching catalog.';
  const ratingNote =
    !query && options.sort === 'rating' ? ' Ranked titles have at least 100 votes.' : '';
  return {
    items: sorted(
      pages.flatMap((page) => page.items),
      options.sort,
    ),
    nextPage: pages.some((result) => result.hasNext) ? page + 1 : null,
    notice: `${prefix}${scope}${ratingNote}`,
  };
}

export async function searchCatalog(options: CatalogOptions): Promise<CatalogPage> {
  checkAborted(options.signal);
  return options.source === 'tvmaze' ? tvmazeSearch(options) : tmdbSearch(options);
}

export async function getMediaDetails(
  media: Media,
  options: DetailsOptions = {},
): Promise<{ media: Media; episodes: Episode[] }> {
  checkAborted(options.signal);
  if (media.provider === 'custom') return { media, episodes: [] };
  const id = numericId(media.providerId);
  if (!id)
    throw new CatalogError(
      'This title has an invalid catalog ID. Try adding it again from search.',
    );
  if (media.provider === 'tvmaze') {
    const response = record(
      await json(`${TVMAZE}/shows/${id}?embed=episodes`, { signal: options.signal }),
    );
    const normalized = tvmazeMedia(response)?.media;
    if (!normalized || normalized.providerId !== id)
      throw new CatalogError('TVmaze returned an unexpected title. Please try again.');
    const embedded = record(response._embedded).episodes;
    // Details expose numbered regular episodes for cumulative progress; schedule
    // refresh retains specials as well. Both validate the complete provider list.
    const episodes: Episode[] = (embedded === undefined ? [] : tvmazeEpisodes(embedded))
      .filter((episode) => !episode.special)
      .map(({ id, season, number, title }) => ({ id, season, number, title }));
    const details = clean({
      ...media,
      ...normalized,
      ...(Array.isArray(embedded)
        ? {
            totalEpisodes: episodes.length || undefined,
            totalSeasons: episodes.length
              ? episodes.reduce((maximum, episode) => Math.max(maximum, episode.season), 0)
              : undefined,
          }
        : {}),
    });
    return { media: details, episodes };
  }
  const token = requireToken(options.token);
  const type = media.kind === 'movie' || media.id.startsWith('tmdb:movie:') ? 'movie' : 'tv';
  const response = await json(
    `${TMDB}/${type}/${id}?append_to_response=external_ids&language=en-US`,
    { token, signal: options.signal },
  );
  const normalized = tmdbMedia(response, type)?.media;
  if (!normalized || normalized.providerId !== id)
    throw new CatalogError('TMDB returned an unexpected title. Please try again.');
  return { media: clean({ ...media, ...normalized }), episodes: [] };
}

/** Explicit, public TVmaze episode refresh including specials; no account credentials. */
export async function getEpisodeSchedule(sourceId: string, signal?: AbortSignal): Promise<import('../core/episode-types').TrackedEpisode[]> {
  if (!/^tvmaze:[1-9]\d{0,14}$/.test(sourceId)) throw new CatalogError('Choose a saved TVmaze series to refresh its episode schedule.');
  const url = `${TVMAZE}/shows/${sourceId.slice(7)}/episodes?specials=1`;
  cache.delete(url); // A user-requested refresh must not silently reuse our ten-minute cache.
  return tvmazeEpisodes(await json(url, { signal }));
}

/** One provider parser; callers decide whether to expose specials. */
function tvmazeEpisodes(response: unknown): import('../core/episode-types').TrackedEpisode[] {
  if (!Array.isArray(response) || response.length > 5_000)
    throw new CatalogError('The episode list is missing or exceeds the supported 5,000-episode limit. Your previous list was kept.');
  const episodes: import('../core/episode-types').TrackedEpisode[] = [];
  const ids = new Set<string>();
  for (const raw of response) {
    const episode = record(raw);
    const episodeId = numericId(episode.id);
    const season = number(episode.season);
    // Zero is the existing unknown-number sentinel, not an inferred episode number.
    const num = episode.number === null ? 0 : number(episode.number);
    if (
      !episodeId || season === undefined || num === undefined ||
      !Number.isSafeInteger(season) || season < 0 ||
      !Number.isSafeInteger(num) || num < 0 || ids.has(episodeId)
    )
      throw new CatalogError('The provider returned an incomplete or invalid episode list. Your previous list was kept.');
    ids.add(episodeId);
    const airdate = string(episode.airdate);
    const airstamp = string(episode.airstamp);
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(airdate) && Number.isFinite(Date.parse(airdate)) && new Date(airdate).toISOString().slice(0, 10) === airdate;
    const validTime = /^\d{4}-\d{2}-\d{2}T/.test(airstamp) && Number.isFinite(Date.parse(airstamp));
    episodes.push(clean({
      id: `tvmaze:episode:${episodeId}`,
      season,
      number: num,
      title: (sanitizeText(episode.name) || `Episode ${num || '?'}`).slice(0, 500),
      special: num === 0 || season === 0 || string(episode.type).includes('special'),
      airdate: validDate ? airdate : undefined,
      airstamp: validTime ? airstamp : undefined,
    }));
  }
  return episodes;
}

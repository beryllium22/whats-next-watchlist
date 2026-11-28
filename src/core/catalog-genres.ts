import { lowerInvariant } from './text';
import type { Media, MediaKind } from './types';

const TVMAZE_GENRES = [
  'Action', 'Adult', 'Adventure', 'Anime', 'Children', 'Comedy', 'Crime', 'DIY',
  'Drama', 'Espionage', 'Family', 'Fantasy', 'Food', 'History', 'Horror', 'Legal',
  'Medical', 'Music', 'Mystery', 'Nature', 'Romance', 'Science-Fiction', 'Sports',
  'Supernatural', 'Thriller', 'Travel', 'War', 'Western',
];
// TVmaze exposes these separately from genres: https://www.tvmaze.com/faq/13/shows
const TVMAZE_TYPES = ['Scripted', 'Animation', 'Reality', 'Talk Show', 'Documentary',
  'Game Show', 'News', 'Sports', 'Variety', 'Award Show', 'Panel Show'];
// TMDB has separate movie and TV genre catalogs, not one universal taxonomy.
const TMDB_MOVIE_GENRES = ['Action', 'Adventure', 'Animation', 'Comedy', 'Crime',
  'Documentary', 'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Music', 'Mystery',
  'Romance', 'Science Fiction', 'Thriller', 'TV Movie', 'War', 'Western'];
const TMDB_TV_GENRES = ['Action & Adventure', 'Animation', 'Comedy', 'Crime',
  'Documentary', 'Drama', 'Family', 'Kids', 'Mystery', 'News', 'Reality',
  'Sci-Fi & Fantasy', 'Soap', 'Talk', 'War & Politics', 'Western'];
export const categoryKey = (category: string): string => {
  const value = lowerInvariant(category.trim()).replace(/[\s-]+/g, '');
  return value === 'scifi' ? 'sciencefiction' : value;
};
export const categoryLabel = (category: string): string =>
  category.startsWith('type:') ? `${category.slice(5)} · show type` : category;
export const mediaCategories = (media: Media): string[] =>
  [...media.genres, ...(media.showType ? [`type:${media.showType}`] : [])];
export const matchesCatalogGenre = (media: Media, category: string): boolean =>
  !category || (category.startsWith('type:')
    ? !!media.showType && categoryKey(media.showType) === categoryKey(category.slice(5))
    : media.genres.some((entry) => categoryKey(entry) === categoryKey(category)));

export type CategoryMatch = 'any' | 'all';

/** Legacy scalar filters keep their meaning. An explicit empty array means cleared. */
export function selectedCategories(value: { genre?: string; categories?: readonly string[] }): string[] {
  const categories = value.categories ?? (value.genre ? [value.genre] : []);
  const unique = new Map<string, string>();
  for (const raw of categories) {
    const category = raw.trim();
    if (category && !unique.has(categoryKey(category))) unique.set(categoryKey(category), category);
  }
  return [...unique.values()];
}

/** Any/all applies within each metadata dimension; genre AND show type must match.
 * A missing dimension is unconstrained, while missing metadata cannot satisfy a
 * selected category. Composite provider genres remain exact categories.
 */
export function matchesCategories(media: Media, categories: readonly string[], mode: CategoryMatch = 'any'): boolean {
  const selected = selectedCategories({ categories });
  const genres = selected.filter(category => !category.startsWith('type:'));
  const types = selected.filter(category => category.startsWith('type:'));
  const matchesGroup = (group: string[]) => !group.length || (mode === 'all'
    ? group.every(category => matchesCatalogGenre(media, category))
    : group.some(category => matchesCatalogGenre(media, category)));
  return matchesGroup(genres) && matchesGroup(types);
}

/** Known provider categories remain selectable before the first matching page.
 * Unknown categories observed in responses and selected legacy values remain usable.
 */
export function catalogGenres(source: 'tvmaze' | 'tmdb', loaded: Media[], selected: string | readonly string[] = '', kind: 'all' | MediaKind = 'all'): string[] {
  const known = source === 'tvmaze'
    ? [...TVMAZE_GENRES, ...TVMAZE_TYPES.map((type) => `type:${type}`)]
    : kind === 'movie' ? TMDB_MOVIE_GENRES : kind === 'all'
      ? [...TMDB_MOVIE_GENRES, ...TMDB_TV_GENRES] : TMDB_TV_GENRES;
  const values = new Map<string, string>();
  for (const category of [...known, ...loaded.filter((m) => kind === 'all' || m.kind === kind).flatMap(mediaCategories), ...selectedCategories(typeof selected === 'string' ? { genre: selected } : { categories: selected })]) {
    if (category.trim() && !values.has(categoryKey(category))) values.set(categoryKey(category), category);
  }
  return [...values.values()].sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b)));
}

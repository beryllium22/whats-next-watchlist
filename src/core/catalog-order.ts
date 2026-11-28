import type { Media } from './types';

/** Session-only provider ranking data. Never changes the persisted library schema. */
const ranking = new WeakMap<Media, { date?: string; popularity: number }>();
const titles = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function validCatalogDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const year = Number(value.slice(0, 4));
  if (year < 1800 || year > 2200) return undefined;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    ? value
    : undefined;
}

export function rememberCatalogRank(media: Media, date: unknown, popularity = 0): Media {
  ranking.set(media, {
    date: validCatalogDate(date),
    popularity: Number.isFinite(popularity) ? popularity : 0,
  });
  return media;
}

export function compareCatalog(
  a: Media,
  b: Media,
  sort: 'popular' | 'rating' | 'title' | 'newest' | 'trending',
): number {
  // Trending rank is the provider feed order, not popularity or title order.
  if (sort === 'trending') return 0;
  const titleOrder = () => titles.compare(a.title, b.title) || a.id.localeCompare(b.id);
  if (sort === 'rating') return (b.rating ?? -1) - (a.rating ?? -1) || titleOrder();
  if (sort === 'newest') {
    // Unknown month/day follows precisely dated titles in the same year.
    const date = (media: Media) => ranking.get(media)?.date ?? (media.year ? `${media.year}-00-00` : '');
    return date(b).localeCompare(date(a)) || titleOrder();
  }
  if (sort === 'popular')
    return (ranking.get(b)?.popularity ?? 0) - (ranking.get(a)?.popularity ?? 0) || titleOrder();
  return titleOrder();
}

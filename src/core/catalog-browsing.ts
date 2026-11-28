import type { Media } from './types';

export const CATALOG_BATCH_SIZE = 24;

/** Keep provider pages unique without imposing an artificial catalog limit. */
export function appendCatalog(current: Media[], incoming: Media[]): Media[] {
  const items = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) {
    items.set(item.id, item);
  }
  return [...items.values()];
}

export function nextVisibleCount(current: number, available: number): number {
  return Math.min(Math.max(0, available), current + CATALOG_BATCH_SIZE);
}

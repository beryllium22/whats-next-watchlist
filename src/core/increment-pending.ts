import type { LibraryState, Media } from './types';
import { resolveMediaId } from './model';

/** Re-resolve identities so a linked alias cannot start a duplicate pending save. */
export function isIncrementPending(
  state: LibraryState,
  media: Media | string,
  pending: ReadonlySet<string>,
): boolean {
  const id = resolveMediaId(state, media) ?? (typeof media === 'string' ? media : media.id);
  return [...pending].some((key) => (resolveMediaId(state, key) ?? key) === id);
}

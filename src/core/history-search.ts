import { resolveMediaId } from './model';
import { lowerInvariant } from './text';
import type { HistoryEvent, LibraryState } from './types';

export type HistoryFilter = 'all' | HistoryEvent['type'];
/** Filter the complete history before pagination; snapshots and chronology are never mutated. */
export function filterHistory(state: LibraryState, query: string, type: HistoryFilter): HistoryEvent[] {
  const needle = lowerInvariant(query.trim());
  return state.history.filter(event => {
    if (type !== 'all' && event.type !== type) return false;
    if (!needle) return true;
    const id = resolveMediaId(state, event.mediaId);
    const title = id ? (state.media[id]?.title ?? 'Saved title') : 'Saved title';
    return lowerInvariant(title).includes(needle);
  }).slice().reverse();
}

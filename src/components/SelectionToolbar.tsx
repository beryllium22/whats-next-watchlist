import type { Media } from '../core/types';
import { resolveMediaId } from '../core/model';
import { MAX_SELECTION } from '../core/workflows';
import type { View, Modal } from '../app-types';
import type { LibraryState } from '../core/types';
import type { Dispatch, SetStateAction } from 'react';

interface SelectionToolbarProps {
  items: Media[];
  selecting: boolean;
  setSelecting: Dispatch<SetStateAction<boolean>>;
  view: View;
  query: string;
  debounced: string;
  setSelection: Dispatch<SetStateAction<Record<string, Media>>>;
  selectedItems: Media[];
  visibleCount: number;
  state: LibraryState;
  setModal: Dispatch<SetStateAction<Modal>>;
  onBulkStatus?: () => void;
  onBulkRemove?: () => void;
}
export function SelectionToolbar({
  items,
  selecting,
  setSelecting,
  view,
  query,
  debounced,
  setSelection,
  selectedItems,
  visibleCount,
  state,
  setModal,
  onBulkStatus,
  onBulkRemove,
}: SelectionToolbarProps) {
  const shown = new Map<string, Media>();
  if (selecting) {
    for (const media of items.slice(0, visibleCount)) {
      const id = resolveMediaId(state, media) ?? media.id;
      shown.set(id, state.media[id] ?? media);
    }
  }
  const next = new Map([...selectedItems.map((media) => [media.id, media] as const), ...shown]);
  const exceedsLimit = next.size > MAX_SELECTION;

  return (
    <div className={`selection-toolbar ${selecting ? 'is-selecting' : ''}`}>
      <button
        className="button secondary small"
        aria-pressed={selecting}
        disabled={view === 'discover' && query.trim() !== debounced}
        onClick={() => {
          setSelecting(!selecting);
          setSelection({});
        }}
      >
        {selecting ? 'Cancel selection' : 'Select titles'}
      </button>
      {selecting && (
        <>
          <strong className="selection-count" role="status">
            {selectedItems.length} selected
          </strong>
          <button
            className="button secondary small"
            disabled={!shown.size || exceedsLimit || (view === 'discover' && query.trim() !== debounced)}
            onClick={() => setSelection(Object.fromEntries(next))}
          >
            Select {shown.size} shown {shown.size === 1 ? 'title' : 'titles'}
          </button>
          <button
            className="text-button"
            disabled={!selectedItems.length}
            onClick={() => setSelection({})}
          >
            Clear selection
          </button>
          <button
            className="button primary small"
            disabled={!selectedItems.length}
            onClick={() => setModal('bulk-playlist')}
          >
            Add to playlist
          </button>
          {view !== 'discover' && onBulkStatus && (
            <button
              className="button secondary small"
              disabled={!selectedItems.length}
              onClick={onBulkStatus}
            >
              Change statuses
            </button>
          )}
          {view !== 'discover' && onBulkRemove && (
            <button
              className="button secondary small"
              disabled={!selectedItems.length}
              onClick={onBulkRemove}
            >
              Remove from playlist
            </button>
          )}
          <p className="helper">
            {exceedsLimit
              ? `Selecting all shown titles would exceed the ${MAX_SELECTION}-title limit. Choose titles individually or clear your selection.`
              : `Choose up to ${MAX_SELECTION} titles. Changing views or filters clears the selection; scrolling keeps it.`}
          </p>
        </>
      )}
    </div>
  );
}

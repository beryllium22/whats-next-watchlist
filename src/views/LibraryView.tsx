import { AutoReveal } from '../components/AutoReveal';
import {
  BookOpen,
  Check,
  FolderHeart,
  Library,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Trash2,
} from 'lucide-react';
import type { Media, Playlist } from '../core/types';
import { getStats } from '../core/model';
import { STATUS_LABELS } from '../components/MediaCard';
import type { View, Modal } from '../app-types';
import type { Dispatch, SetStateAction, RefObject, ReactNode } from 'react';
import { EmptyState } from '../components/EmptyState';
import { shownPlaylistDescription } from '../core/playlist-summary';

interface LibraryViewProps {
  onAddTitles: () => void;
  onClearFilters: () => void;
  view: View;
  heading: string;
  playlist: Playlist | undefined;
  setEditingPlaylist: Dispatch<SetStateAction<Playlist | undefined>>;
  setModal: Dispatch<SetStateAction<Modal>>;
  randomPick: () => void;
  stats: ReturnType<typeof getStats>;
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  searchInput: RefObject<HTMLInputElement | null>;
  visibleCount: number;
  setVisibleCount: Dispatch<SetStateAction<number>>;
  statusFilter: string;
  setStatusFilter: Dispatch<SetStateAction<string>>;
  librarySort: string;
  setLibrarySort: Dispatch<SetStateAction<string>>;
  savedItems: Media[];
  extraFilters?: ReactNode;
  hasExtraFilters?: boolean;
  card: (media: Media, reorder?: boolean) => ReactNode;
  selectionToolbar: (items: Media[]) => ReactNode;
  navigate: (next: View, listId?: string) => void;
}
export function LibraryView({
  onAddTitles,
  onClearFilters,
  view,
  heading,
  playlist,
  setEditingPlaylist,
  setModal,
  randomPick,
  stats,
  query,
  setQuery,
  searchInput,
  visibleCount,
  setVisibleCount,
  statusFilter,
  setStatusFilter,
  librarySort,
  setLibrarySort,
  savedItems,
  extraFilters,
  hasExtraFilters,
  card,
  selectionToolbar,
}: LibraryViewProps) {
  return (
    <>
      <div className="page-title">
        <div>
          <h1>{heading}</h1>
          <p>
            {view === 'playlist'
              ? shownPlaylistDescription(playlist?.description, 'Titles in this watchlist.')
              : 'Every saved title. One place for your progress.'}
          </p>
        </div>
        <div className="inline-actions">
          {view === 'playlist' && playlist && (
            <>
              <button
                className="icon-button"
                aria-label="Edit playlist"
                onClick={() => {
                  setEditingPlaylist(playlist);
                  setModal('edit-playlist');
                }}
              >
                <Pencil size={18} />
              </button>
              <button
                className="icon-button"
                aria-label="Delete playlist"
                onClick={() => {
                  setEditingPlaylist(playlist);
                  setModal('delete-playlist');
                }}
              >
                <Trash2 size={18} />
              </button>
            </>
          )}
          <button className="text-button" onClick={randomPick}>
            <Shuffle size={16} />
            Random pick
          </button>
          <button className="text-button" onClick={() => setModal('custom')}>Add manually</button>
          <button className="button primary" onClick={onAddTitles}>
            <Plus size={16} />
            Add titles
          </button>
        </div>
      </div>
      {view === 'library' && (
        <div className="stats-row">
          {[
            { label: 'In your library', value: stats.total, Icon: Library },
            { label: 'Currently watching', value: stats.watching, Icon: Play },
            { label: 'Titles completed', value: stats.completed, Icon: Check },
            { label: 'Episodes logged', value: stats.episodes, Icon: BookOpen },
          ].map(({ label, value, Icon }) => (
            <div className="stat-card" key={label}>
              <Icon size={19} />
              <div>
                <strong>{value.toLocaleString()}</strong>
                <span>{label}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="library-toolbar">
        <div className="search-box">
          <Search size={18} />
          <input
            ref={searchInput}
            type="search"
            aria-label="Search saved titles"
            aria-keyshortcuts="Control+/ Meta+/"
            placeholder="Search your saved titles…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleCount(24);
            }}
          />
          <kbd aria-hidden="true">Ctrl/⌘ + /</kbd>
        </div>
        <select
          aria-label="Filter watch status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setVisibleCount(24);
          }}
        >
          <option value="all">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <option value={value} key={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Sort saved titles"
          value={librarySort}
          onChange={(e) => setLibrarySort(e.target.value)}
        >
          {view === 'playlist' && <option value="manual">Playlist order</option>}
          <option value="recent">Recently updated</option>
          <option value="title">Title A–Z</option>
          <option value="rating">Catalog rating</option>
          <option value="progress">Episodes watched</option>
        </select>
      </div>
      {extraFilters}
      <div className="results-caption">
        <span>
          {savedItems.length} {savedItems.length === 1 ? 'title' : 'titles'}
        </span>
        {view === 'playlist' && <span>Progress is shared with your whole library</span>}
      </div>
      {!!savedItems.length && selectionToolbar(savedItems)}
      <div className="media-grid">
        {savedItems
          .slice(0, visibleCount)
          .map((m) => card(m, view === 'playlist' && librarySort === 'manual'))}
      </div>
      <AutoReveal
        shown={visibleCount}
        total={savedItems.length}
        onReveal={() => setVisibleCount((n) => Math.min(savedItems.length, n + 24))}
      />
      {!savedItems.length && (
        <EmptyState
          icon={FolderHeart}
          title={
            query || statusFilter !== 'all' || hasExtraFilters
              ? 'Nothing matches these filters'
              : 'No saved titles yet'
          }
          description={
            query && statusFilter === 'all' && !hasExtraFilters
              ? 'Try a different title, or clear the search.'
              : query || statusFilter !== 'all' || hasExtraFilters
                ? 'Clear filters to see your saved titles again.'
                : 'Browse movies, series and anime, then use + to save a title. You can also add a custom title.'
          }
          action={query || statusFilter !== 'all' || hasExtraFilters ? onClearFilters : onAddTitles}
          label={query || statusFilter !== 'all' || hasExtraFilters ? 'Clear filters' : 'Add titles'}
        />
      )}
    </>
  );
}

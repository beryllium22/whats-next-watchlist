import { CategoryPicker } from '../components/CategoryPicker';
import {
  ArrowRight,
  ExternalLink,
  Film,
  LoaderCircle,
  Play,
  Search,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import type { Media } from '../core/types';
import { getProgress, getStats } from '../core/model';
import { bookmarkText } from '../core/workflows';
import { CATALOG_BATCH_SIZE } from '../core/catalog-browsing';
import { progressPresentation } from '../core/progress-presentation';
import { LibraryWelcome } from '../components/LibraryWelcome';
import { PROVIDER_LABELS } from '../components/MediaCard';
import type { View, Sort, Modal } from '../app-types';
import type { LibraryState } from '../core/types';
import type { Dispatch, SetStateAction, ReactNode } from 'react';
import { EmptyState } from '../components/EmptyState';
import type { useCatalogBrowsing } from '../hooks/useCatalogBrowsing';

interface DiscoverViewProps {
  destinationName?: string;
  onFinishAdding: () => void;
  onChoose: () => void;
  onSettings: (category: 'Files & portability' | 'Catalogs & ratings') => void;
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  state: LibraryState;
  stats: ReturnType<typeof getStats>;
  watching: Media[];
  navigate: (next: View, listId?: string) => void;
  setSelected: Dispatch<SetStateAction<Media | null>>;
  setModal: Dispatch<SetStateAction<Modal>>;
  openMedia: (media: Media) => void;
  card: (media: Media, reorder?: boolean) => ReactNode;
  selectionToolbar: (items: Media[]) => ReactNode;
  catalogBrowsing: ReturnType<typeof useCatalogBrowsing>;
}
export function DiscoverView({
  destinationName,
  onFinishAdding,
  onChoose,
  onSettings,
  query,
  setQuery,
  state,
  stats,
  watching,
  navigate,
  setSelected,
  setModal,
  openMedia,
  card,
  selectionToolbar,
  catalogBrowsing,
}: DiscoverViewProps) {
  const {
    searchInput,
    kind,
    source,
    sort,
    setSort,
    categories,
    setCategories,
    categoryMatch,
    setCategoryMatch,
    genreOptions,
    scanPaused,
    setScanPaused,
    token,
    catalog,
    setPage,
    catalogGrid,
    nextPage,
    loading,
    catalogError,
    catalogTransitioning,
    notice,
    setRetry,
    visibleCount,
    displayCatalog,
    catalogSentinel,
    switchCatalog,
    switchCatalogType,
    backToCatalog,
  } = catalogBrowsing;
  return (
    <>
      <h1 className={stats.total > 0 ? 'discover-title' : 'visually-hidden'}>Discover</h1>
      {!!watching.length && !query && (
        <section className="continue-section">
          <div className="section-heading">
            <div>
              <h2>Continue watching</h2>
            </div>
            <button className="text-button" onClick={() => navigate('continue')}>
              View all
              <ArrowRight size={15} />
            </button>
          </div>
          <div className="continue-grid">
            {watching.slice(0, 4).map((m) => {
              const progress = getProgress(state, m.id);
              const presentation = progressPresentation(m, progress);
              return (
              <button className="continue-card" key={m.id} onClick={() => openMedia(m)}>
                {m.imageUrl ? (
                  <img src={m.imageUrl} alt="" loading="lazy" />
                ) : (
                  <span className="continue-placeholder">
                    <Film size={22} />
                  </span>
                )}
                <span>
                  <strong>{m.title}</strong>
                  <small>{bookmarkText(m, progress)}</small>
                  {presentation.percent !== null && (
                    <i className="progress-track">
                      <i style={{ width: `${presentation.percent}%` }} />
                    </i>
                  )}
                </span>
                <span className="continue-play">
                  <Play size={14} fill="currentColor" />
                </span>
              </button>
              );
            })}
          </div>
        </section>
      )}
      <section className="catalog-section">
        {destinationName && <div className="results-caption browse-destination" role="status"><span>Adding to <strong>{destinationName}</strong> · + adds to this list; progress alone does not</span><button className="button secondary small" onClick={onFinishAdding}>Done</button></div>}
        <h2 className="visually-hidden">Browse catalog</h2>
        <div className="catalog-primary">
        <div className="search-box">
          <Search size={20} />
          <input
            ref={searchInput}
            type="search"
            placeholder={
              sort === 'trending' ? 'Filter this week’s trending titles…' : kind === 'anime' ? 'Search anime by title…' : 'Search for a show, anime, or movie…'
            }
            aria-label="Search catalog"
            aria-keyshortcuts="Control+/ Meta+/"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
            maxLength={160}
          />
          <kbd aria-hidden="true">Ctrl/⌘ + /</kbd>
        </div>
        <div className="catalog-toolbar">
          <div className="segmented" role="group" aria-label="Catalog type">
            {(
              [
                { key: 'all', title: 'All series' },
                { key: 'tv', title: 'Series' },
                { key: 'anime', title: 'Anime' },
                { key: 'movie', title: 'Movies' },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                className={kind === item.key ? 'active' : ''}
                aria-pressed={kind === item.key}
                onClick={() => switchCatalogType(item.key)}
              >
                {item.key === 'all' && source === 'tmdb' ? 'All titles' : item.title}
              </button>
            ))}
          </div>
          <div className="toolbar-selects">
            <select
              value={sort}
              aria-label="Sort catalog"
              onChange={(e) => {
                setSort(e.target.value as Sort);
                setPage(0);
              }}
            >
              <option value="popular">
                {source === 'tvmaze' ? (query ? 'Best match' : 'Catalog order') : 'Popular'}
              </option>
              <option value="rating">{source === 'tmdb' && !query ? 'Highest rated · 100+ votes' : 'Highest rated'}</option>
              {source === 'tmdb' && <option value="trending">Trending this week</option>}
              <option value="title">Title A–Z</option>
              <option value="newest">Newest premieres / releases</option>
            </select>
          </div>
        </div>
        </div>
        <CategoryPicker collapsible label="Catalog categories" options={genreOptions} selected={categories} match={categoryMatch} onChange={setCategories} onMatchChange={setCategoryMatch} />
        <details className="catalog-options">
          <summary>Options · {source === 'tvmaze' ? 'TVmaze' : 'TMDB'}</summary>
          <div className="inline-actions">
            <button className="text-button" onClick={() => setModal('custom')}>Add manually</button>
            <button className="text-button" onClick={onChoose}>Random pick</button>
            <select
              value={source}
              aria-label="Catalog source"
              onChange={(e) => switchCatalog(e.target.value as typeof source)}
            >
              <option value="tvmaze">TVmaze</option>
              <option value="tmdb">TMDB{!token ? ' · token needed' : ''}</option>
            </select>
            <button className="text-button" onClick={() => onSettings('Catalogs & ratings')}>Catalog connections & ratings</button>
          </div>
          <p className="helper">Catalog ratings are out of 10.</p>
          {!catalogTransitioning && notice && <p className="helper">{notice}</p>}
          <p className="helper">TVmaze covers series and anime. TMDB adds movies with your own free token, kept only for this session. Filters apply to loaded results, not every title in a provider’s catalog. Show types are labeled separately from genres; provider tags and coverage vary.</p>
        </details>
        {source === 'tmdb' && !token ? (
          <div className="connect-panel">
            <span className="empty-icon">
              <Film size={27} />
            </span>
            <div>
              <h3>Connect the movie catalog</h3>
              <p>
                Connect your own free TMDB Read Access Token in Settings. TVmaze is already ready
                for TV and anime.
              </p>
              <div className="inline-actions">
                <button className="button primary" onClick={() => onSettings('Catalogs & ratings')}>
                  Connect TMDB
                  <ArrowRight size={16} />
                </button>
                <button className="button secondary" onClick={() => {
                  switchCatalog('tvmaze');
                  backToCatalog();
                }}>
                  Browse {PROVIDER_LABELS.tvmaze} instead
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="catalog-results-row">
            <div className="results-caption">
              <span role="status" aria-live="polite">
                {catalogTransitioning
                  ? 'Updating catalog results…'
                  : loading && !catalog.length
                    ? 'Finding your next favorites…'
                    : `${Math.min(visibleCount, displayCatalog.length)} of ${displayCatalog.length} ${categories.length || query.trim() ? 'matching loaded' : 'loaded'} titles`}
              </span>
            </div>
            {!catalogTransitioning && !!categories.length && (
              <div className="catalog-notice">
                <div className="inline-actions">
                  {nextPage !== null && !catalogError && (
                    <button className="text-button" aria-pressed={scanPaused} onClick={() => setScanPaused((value) => !value)}>
                      {scanPaused ? 'Resume catalog loading' : 'Pause catalog loading'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {!catalogTransitioning && !!displayCatalog.length && selectionToolbar(displayCatalog)}
            </div>
            <div
              className="media-grid catalog-grid"
              ref={catalogGrid}
              role="group"
              aria-label="Catalog titles"
              aria-busy={loading || catalogTransitioning}
            >
              {!catalogTransitioning && displayCatalog.slice(0, visibleCount).map((m) => card(m))}
              {(catalogTransitioning || (loading && !catalog.length)) &&
                Array.from({ length: 12 }, (_, i) => (
                  <div className="skeleton-card" key={i} aria-hidden="true">
                    <div />
                    <span />
                    <small />
                  </div>
                ))}
            </div>
            {!catalogTransitioning && !loading && !displayCatalog.length && !catalogError && nextPage === null && (
              <EmptyState
                title={categories.length ? 'No matching categories in these results' : 'No matches this time'}
                description={categories.length ? 'Clear the categories or try another search or catalog. This does not mean the title is unavailable elsewhere.' : 'Try another title, switch catalogs, or add your own. Anime coverage varies by provider.'}
                action={() => categories.length ? setCategories([]) : setModal('custom')}
                label={categories.length ? 'Show all categories' : 'Add manually'}
              />
            )}
            {!catalogTransitioning && catalogError && (
              <div className="error-panel" role="alert">
                <WifiOff size={24} />
                <div>
                  <h3>Could not load the catalog</h3>
                  <p>{catalogError}</p>
                  <p>Your saved titles and progress are still available.</p>
                  <div className="inline-actions">
                    <button
                      className="button secondary small"
                      onClick={() => setRetry((n) => n + 1)}
                    >
                      Try again
                    </button>
                    <button className="text-button" onClick={() => navigate('library')}>
                      Open my library
                      <ArrowRight size={14} />
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div
              className="load-more catalog-load-more"
              ref={catalogSentinel}
              data-testid="catalog-sentinel"
            >
              {!catalogTransitioning && (loading || catalog.length > 0 || nextPage !== null) && !catalogError && (
                <p className="catalog-auto-status" role="status">
                  {loading && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
                  {loading
                    ? categories.length > 0 && !displayCatalog.length ? 'Checking more titles for these categories…' : 'Loading more titles…'
                    : scanPaused && nextPage !== null
                      ? 'Catalog loading paused.'
                    : nextPage === null && visibleCount >= displayCatalog.length
                      ? sort === 'trending' ? 'End of this week’s returned trending feed.' : 'You’ve reached the end of these results.'
                      : categories.length > 0 && !displayCatalog.length ? 'No matches yet. Keep scrolling to check more pages.' : 'Keep scrolling to explore more titles'}
                </p>
              )}
              {!catalogTransitioning && notice.includes('500 pages') && <p className="helper">{notice}</p>}
              {!catalogTransitioning && catalog.length > CATALOG_BATCH_SIZE && (
                <button className="text-button" onClick={backToCatalog}>
                  Back to catalog filters
                </button>
              )}
            </div>
          </>
        )}
        {stats.total === 0 && !query && <details className="catalog-getting-started"><summary>Getting started</summary>
      {stats.total === 0 && !query && (
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow">
              <span />
              FOR THE LOVE OF A GOOD STORY
            </span>
            <h2 className="hero-title">
              So, what’s <em>next?</em>
            </h2>
            <p>
              The shows you’ve been meaning to watch.
              <br />
              The place you left off. All here, all yours.
            </p>
            <button
              className="hero-link"
              onClick={() => {
                backToCatalog();
              }}
            >
              Find your next favorite <ArrowRight size={17} />
            </button>
          </div>
          <div className="hero-art" aria-hidden="true">
            <span className="orbit orbit-one" />
            <span className="orbit orbit-two" />
            <div className="hero-ticket back">
              <Film size={29} />
              <span>
                ONE MORE
                <br />
                CHAPTER
              </span>
              <i>✦ ✦ ✦</i>
            </div>
            <div className="hero-ticket front">
              <Play size={31} fill="currentColor" />
              <span>
                A GOOD
                <br />
                STORY AWAITS.
              </span>
              <div className="ticket-line" />
              <small>YOUR NEXT GREAT WATCH</small>
            </div>
            <Sparkles className="hero-spark" size={25} />
          </div>
        </section>
      )}
      {stats.total === 0 && !query && (
        <LibraryWelcome
          onBrowse={backToCatalog}
          onCreate={() => {
            setSelected(null);
            setModal('new-playlist');
          }}
          onImport={() => onSettings('Files & portability')}
        />
      )}
        </details>}
        <div className="source-footer">
          {source === 'tvmaze' ? (
            <>
              Data from{' '}
              <a href="https://www.tvmaze.com" target="_blank" rel="noopener noreferrer">
                TVmaze
                <ExternalLink size={11} />
              </a>{' '}
              · CC BY-SA
            </>
          ) : (
            <>
              Data from{' '}
              <a href="https://www.themoviedb.org" target="_blank" rel="noopener noreferrer">
                TMDB
                <ExternalLink size={11} />
              </a>
            </>
          )}
          <span>A missing title? Your custom entries always have a place.</span>
        </div>
      </section>
    </>
  );
}

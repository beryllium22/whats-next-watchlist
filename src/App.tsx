import { ListsTransfer } from './backup/ListsTransfer';
import { selectedCategories } from './core/catalog-genres';
import { EpisodePanel } from './components/EpisodePanel';
import { EpisodeInbox } from './components/EpisodeInbox';
import { BackupScheduler } from './backup/BackupRecovery';
import {
  SmartFilters,
  SmartPickDialog,
  BulkOrganizationDialog,
  OrganizationUndoBanner,
} from './components/SmartOrganization';
import { defaultSmartCriteria, matchesSmartFilter } from './core/organization';
import type { SmartFilterCriteria } from './core/organization';
import { duplicateCandidates } from './core/duplicate-candidates';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { PlaylistUndoToast, Toast } from './components/Toast';
import type { PlaylistRemoval } from './core/store';
import { DiscoverView } from './views/DiscoverView';
import { LibraryView } from './views/LibraryView';
import { PlaylistsView } from './views/PlaylistsView';
import { HistoryView } from './views/HistoryView';
import { MilestonesView } from './views/MilestonesView';
import { SelectionToolbar } from './components/SelectionToolbar';
import { EmptyState } from './components/EmptyState';
import { useCatalogBrowsing } from './hooks/useCatalogBrowsing';
import type { View, Modal } from './app-types';
import { messageOf } from './core/errors';
import { applyAppearance, posterSize } from './core/appearance';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { LibraryAction, Media, Playlist, WatchProgress } from './core/types';
import {
  ACHIEVEMENTS,
  getAchievementMetrics,
  getProgress,
  getStats,
  resolveMediaId,
} from './core/model';
import { libraryStore } from './core/store';
import { MAX_SELECTION } from './core/workflows';
import { isIncrementPending } from './core/increment-pending';
import { CATALOG_BATCH_SIZE } from './core/catalog-browsing';
import { clearCatalogCache } from './catalog';
import { MediaCard } from './components/MediaCard';
import { MutationDialog } from './components/MutationDialog';
import { progressVersion } from './core/progress-edit';
import { DetailDialog } from './components/DetailDialog';
import { CustomEditor, ListPicker, PlaylistEditor, SettingsDialog } from './components/EditDialogs';
import { Celebration, primeSound } from './components/Celebration';
import { ContinueWatching } from './components/ContinueWatching';
import { BulkPlaylistDialog } from './components/BulkPlaylistDialog';
import { ProgressUndo } from './components/ProgressUndo';

export default function App() {
  const {
    state,
    ready,
    error: storageError,
    organizationUndo,
  } = useSyncExternalStore(libraryStore.subscribe, libraryStore.getSnapshot);
  const [view, setView] = useState<View>('discover');
  const [activePlaylist, setActivePlaylist] = useState('watch-later');
  const [modal, setModal] = useState<Modal>(null);
  const [selected, setSelected] = useState<Media | null>(null);
  const [detailEpisodes, setDetailEpisodes] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState<Playlist>();
  const catalogBrowsing = useCatalogBrowsing({ view, ready, modal, state });
  const {
    query,
    setQuery,
    debounced,
    searchInput,
    kind,
    setKind,
    source,
    setSource,
    sort,
    setSort,
    token,
    setToken,
    setCatalog,
    setPage,
    completedRequest,
    discoverPosition,
    restoreDiscover,
    setNextPage,
    setRetry,
    visibleCount,
    setVisibleCount,
  } = catalogBrowsing;
  const [browseDestination, setBrowseDestination] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [librarySort, setLibrarySort] = useState('recent');
  const [advancedFilters, setAdvancedFilters] = useState(defaultSmartCriteria);
  const [lastPickId, setLastPickId] = useState<string>();
  const [historyCount, setHistoryCount] = useState(40);
  const [toast, setToast] = useState<{ message: string; error: boolean } | null>(null);
  const [playlistUndo, setPlaylistUndo] = useState<{ receipt: PlaylistRemoval; keyboard: boolean } | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [celebrationQueue, setCelebrationQueue] = useState<string[]>([]);
  const [mergeId, setMergeId] = useState('');
  const [mergeQuery, setMergeQuery] = useState('');
  const [settingsCategory, setSettingsCategory] = useState<
    'Appearance' | 'Files & portability' | 'Backup' | 'Watch sites' | 'Catalogs & ratings'
  >('Appearance');
  const openSettings = (category: typeof settingsCategory) => {
    setSettingsCategory(category);
    setModal('settings');
  };
  const [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState<Record<string, Media>>({});
  const previousBadges = useRef<Set<string> | null>(null);
  const incrementing = useRef(new Set<string>());
  const [pendingIncrements, setPendingIncrements] = useState<ReadonlySet<string>>(new Set());
  const skipCelebrations = useRef(false);
  const importingBackup = useRef(false);
  const notify = useCallback(
    (message: string, isError = false) => setToast({ message, error: isError }),
    [],
  );
  const stats = useMemo(() => getStats(state), [state]);
  const metrics = useMemo(() => getAchievementMetrics(state), [state]);
  const playlist = state.playlists.find((p) => p.id === activePlaylist);
  const selectedItems = useMemo(
    () => [
      ...new Map(
        Object.values(selection).map((m) => {
          const id = resolveMediaId(state, m);
          return [id ?? m.id, id ? state.media[id] : m] as const;
        }),
      ).values(),
    ],
    [selection, state],
  );
  const selectedKeys = new Set(selectedItems.map((m) => m.id));
  const selectionScope = `${view}|${activePlaylist}|${query}|${source}|${kind}|${sort}|${JSON.stringify(catalogBrowsing.categories)}|${catalogBrowsing.categoryMatch}|${statusFilter}|${librarySort}|${JSON.stringify(advancedFilters)}`;
  useEffect(() => {
    setSelection({});
    setSelecting(false);
  }, [selectionScope]);
  useEffect(() => {
    void libraryStore.load().catch((err) => notify(messageOf(err), true));
  }, [notify]);
  useEffect(
    () => applyAppearance(state.settings),
    [state.settings.theme, state.settings.accent, state.settings.reducedMotion],
  );
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.error ? 8000 : 4500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    window.addEventListener('online', change);
    window.addEventListener('offline', change);
    const keyboard = (e: KeyboardEvent) => {
      const input = searchInput.current;
      if (
        !input?.isConnected ||
        input.disabled ||
        modal ||
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.key !== '/' ||
        e.ctrlKey === e.metaKey ||
        e.altKey
      ) return;

      const target = e.composedPath().find((node): node is Element => node instanceof Element);
      if (
        target?.closest('input, textarea, select, [role="textbox"], [role="combobox"], [role="spinbutton"]') ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) return;

      input.focus();
      if (document.activeElement === input) e.preventDefault();
    };
    window.addEventListener('keydown', keyboard);
    return () => {
      window.removeEventListener('online', change);
      window.removeEventListener('offline', change);
      window.removeEventListener('keydown', keyboard);
    };
  }, [modal, searchInput]);
  useEffect(() => {
    if (!ready) return;
    const current = new Set(Object.keys(state.achievements));
    if (previousBadges.current && !skipCelebrations.current && !importingBackup.current) {
      const fresh = [...current].filter((id) => !previousBadges.current!.has(id));
      if (fresh.length) setCelebrationQueue((queue) => [...queue, ...fresh]);
    }
    previousBadges.current = current;
    skipCelebrations.current = false;
  }, [state.achievements, ready]);
  const closeCelebration = useCallback(() => setCelebrationQueue((q) => q.slice(1)), []);
  const navigate = (next: View, listId?: string) => {
    setBrowseDestination(null);
    if (next === view && (!listId || listId === activePlaylist)) return;
    if (view === 'discover')
      discoverPosition.current = { query, visibleCount, top: window.scrollY };
    restoreDiscover.current = next === 'discover';
    setView(next);
    if (listId) setActivePlaylist(listId);
    setQuery(next === 'discover' ? discoverPosition.current.query : '');
    setStatusFilter('all');
    setAdvancedFilters(defaultSmartCriteria());
    setVisibleCount(next === 'discover' ? discoverPosition.current.visibleCount : 24);
    setSelection({});
    setSelecting(false);
    if (next === 'playlist') setLibrarySort('manual');
    else if (next === 'library' && librarySort === 'manual') setLibrarySort('recent');
    if (next !== 'discover') window.scrollTo({ top: 0, behavior: 'instant' });
  };
  const startAddingTitles = () => {
    const destination = view === 'playlist' ? playlist?.id ?? null : null;
    navigate('discover');
    setBrowseDestination(destination);
    requestAnimationFrame(() => catalogBrowsing.backToCatalog());
  };
  const clearLibraryFilters = () => {
    setQuery(''); setStatusFilter('all'); setAdvancedFilters(defaultSmartCriteria()); setVisibleCount(24);
  };
  const openMedia = useCallback((media: Media, showEpisodes = false) => {
    setDetailEpisodes(showEpisodes);
    const current = libraryStore.getSnapshot().state;
    const id = resolveMediaId(current, media);
    setSelected(id ? current.media[id] : media);
    setModal('detail');
  }, []);
  const perform = useCallback((action: LibraryAction, message?: string) => {
    if (state.settings.soundEnabled) primeSound();
    void libraryStore
      .dispatch(action)
      .then(() => {
        if (message) notify(message);
      })
      .catch((err) => notify(messageOf(err), true));
  }, [state.settings.soundEnabled, notify]);
  const ensureSaved = useCallback(async (media: Media) => {
    let current = libraryStore.getSnapshot().state;
    let id = resolveMediaId(current, media);
    if (!id) {
      await libraryStore.dispatch({
        type: 'addMedia',
        media,
        playlistId: current.playlists.some((p) => p.id === 'watch-later')
          ? 'watch-later'
          : undefined,
      });
      current = libraryStore.getSnapshot().state;
      id = resolveMediaId(current, media);
    }
    if (!id) throw new Error('This title could not be saved.');
    return id;
  }, []);
  const quickAdd = useCallback((media: Media) => {
    if (view === 'discover' && browseDestination) {
      const destination = libraryStore.getSnapshot().state.playlists.find((list) => list.id === browseDestination);
      if (!destination) { notify('This watchlist no longer exists. Choose another destination.', true); return; }
      const existingId = resolveMediaId(libraryStore.getSnapshot().state, media);
      if (existingId && destination.mediaIds.includes(existingId)) {
        setSelected(libraryStore.getSnapshot().state.media[existingId]); setModal('list-picker'); return;
      }
      void libraryStore.dispatch({ type: 'addMedia', media, playlistId: destination.id })
        .then(() => notify(`${media.title} saved to ${destination.name}.`))
        .catch((error) => notify(messageOf(error), true));
      return;
    }
    const current = libraryStore.getSnapshot().state;
    const id = resolveMediaId(current, media);
    if (id) {
      setSelected(current.media[id]);
      setModal('list-picker');
      return;
    }
    void ensureSaved(media)
      .then(() =>
        notify(
          `${media.title} saved to ${libraryStore.getSnapshot().state.playlists.find((list) => list.id === (view === 'discover' && browseDestination ? browseDestination : 'watch-later'))?.name ?? 'your library'}.`,
        ),
      )
      .catch((err) => notify(messageOf(err), true));
  }, [view, browseDestination, ensureSaved, notify]);
  const saveProgress = async (
    media: Media,
    patch: Partial<WatchProgress>,
    expectedToken: string,
  ) => {
    if (state.settings.soundEnabled) primeSound();
    return libraryStore.saveProgress(media, patch, expectedToken);
  };
  const increment = useCallback(async (media: Media) => {
    const current = libraryStore.getSnapshot().state;
    const id = resolveMediaId(current, media) ?? media.id;
    if (isIncrementPending(current, media, incrementing.current)) return;
    incrementing.current.add(id);
    setPendingIncrements(new Set(incrementing.current));
    try {
      if (current.settings.soundEnabled) primeSound();
      await libraryStore.incrementProgress(id);
      notify(
        media.kind === 'custom'
          ? 'Logged one more part. The paused minute is unchanged.'
          : 'Logged one more episode. The season, episode, and paused minute are unchanged.',
      );
    } finally {
      incrementing.current.delete(id);
      setPendingIncrements(new Set(incrementing.current));
    }
  }, [notify]);
  // Stable callbacks let unchanged posters skip renders as more results arrive.
  const incrementCard = useCallback((media: Media) => {
    void increment(media).catch((err) => notify(messageOf(err), true));
  }, [increment, notify]);
  const removeCard = useCallback((media: Media, keyboard: boolean) => {
    void libraryStore.removePlaylistTitle(activePlaylist, media)
      .then((receipt) => { if (receipt) setPlaylistUndo({ receipt, keyboard }); })
      .catch((error) => notify(messageOf(error), true));
  }, [activePlaylist, notify]);
  const moveCard = useCallback((media: Media, direction: -1 | 1) => {
    perform({ type: 'moveInPlaylist', playlistId: activePlaylist, mediaId: media.id, direction });
  }, [activePlaylist, perform]);
  const toggleSelection = (media: Media) => {
    const id = resolveMediaId(state, media) ?? media.id;
    const next = Object.fromEntries(selectedItems.map((m) => [m.id, m]));
    if (next[id]) delete next[id];
    else if (selectedItems.length >= MAX_SELECTION) {
      notify(`Choose up to ${MAX_SELECTION} titles at a time.`, true);
      return;
    } else next[id] = state.media[id] ?? media;
    setSelection(next);
  };
  const selectionToolbar = (items: Media[]) => (
    <SelectionToolbar
      items={items}
      selecting={selecting}
      setSelecting={setSelecting}
      view={view}
      query={query}
      debounced={debounced}
      setSelection={setSelection}
      selectedItems={selectedItems}
      visibleCount={visibleCount}
      state={state}
      setModal={setModal}
      onBulkStatus={() => setModal('bulk-status')}
      onBulkRemove={view !== 'discover' ? () => setModal('bulk-remove') : undefined}
    />
  );
  const card = (media: Media, reorder = false) => {
    const id = resolveMediaId(state, media);
    const progress = id ? getProgress(state, id) : undefined;
    const item = (
      <MediaCard
        key={media.id}
        media={id ? state.media[id] : media}
        actionMedia={media}
        saved={view === 'discover' && browseDestination ? !!id && !!state.playlists.find((list) => list.id === browseDestination)?.mediaIds.includes(id) : !!id}
        progress={progress}
        addDestination={
          state.playlists.find((list) => list.id === (view === 'discover' && browseDestination ? browseDestination : 'watch-later'))?.name ?? 'your library'
        }
        onOpen={openMedia}
        onAdd={quickAdd}
        onRemove={view === 'playlist' && id ? removeCard : undefined}
        incrementPending={isIncrementPending(state, media, pendingIncrements)}
        onIncrement={id ? incrementCard : undefined}
        onMove={reorder ? moveCard : undefined}
      />
    );
    return selecting ? (
      <div
        key={media.id}
        className={`selectable-card ${selectedKeys.has(id ?? media.id) ? 'is-selected' : ''}`}
      >
        <label className="selection-toggle">
          <input
            type="checkbox"
            aria-label={`Select ${media.title}`}
            checked={selectedKeys.has(id ?? media.id)}
            onChange={() => toggleSelection(media)}
          />
          Select title
        </label>
        {item}
      </div>
    ) : (
      item
    );
  };
  const savedItems = useMemo(() => {
    let items =
      view === 'playlist'
        ? (playlist?.mediaIds ?? []).map((id) => state.media[id]).filter(Boolean)
        : Object.values(state.media);
    items = items.filter((m) =>
      matchesSmartFilter(m, state, {
        ...advancedFilters,
        query,
        status: statusFilter as SmartFilterCriteria['status'],
        sort: librarySort as SmartFilterCriteria['sort'],
      }),
    );
    if (librarySort === 'title') items.sort((a, b) => a.title.localeCompare(b.title));
    if (librarySort === 'rating') items.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    if (librarySort === 'recent')
      items.sort((a, b) =>
        getProgress(state, b.id).updatedAt.localeCompare(getProgress(state, a.id).updatedAt),
      );
    if (librarySort === 'progress')
      items.sort(
        (a, b) =>
          getProgress(state, b.id).episodesWatched - getProgress(state, a.id).episodesWatched,
      );
    return items;
  }, [state, playlist, view, query, statusFilter, librarySort, advancedFilters]);
  const watching = useMemo(
    () =>
      Object.values(state.media)
        .filter((m) => getProgress(state, m.id).status === 'watching')
        .sort((a, b) =>
          getProgress(state, b.id).updatedAt.localeCompare(getProgress(state, a.id).updatedAt),
        )
        .slice(0, 4),
    [state],
  );
  const randomPick = () => setModal('smart-pick');
  const smartCriteria: SmartFilterCriteria = {
    ...advancedFilters,
    query,
    status: statusFilter as SmartFilterCriteria['status'],
    sort: librarySort as SmartFilterCriteria['sort'],
  };
  const changeSmartCriteria = (criteria: SmartFilterCriteria) => {
    setAdvancedFilters(criteria);
    setQuery(criteria.query);
    setStatusFilter(criteria.status);
    setLibrarySort(view !== 'playlist' && criteria.sort === 'manual' ? 'recent' : criteria.sort);
    setVisibleCount(24);
  };
  const activeBadge = ACHIEVEMENTS.find((b) => b.id === celebrationQueue[0]);
  const selectedId = selected ? resolveMediaId(state, selected) : undefined;
  const heading =
    view === 'discover'
      ? 'Discover'
      : view === 'continue'
        ? 'Continue watching'
        : view === 'library'
          ? 'My library'
          : view === 'playlists'
            ? 'Your playlists'
            : view === 'playlist'
              ? (playlist?.name ?? 'Playlist')
              : view === 'history'
                ? 'Watch history'
                : 'Little milestones';
  return (
    <div
      className={`app ${posterSize(state.settings) === 'small' ? 'compact' : posterSize(state.settings) === 'large' ? 'large-posters' : ''}`}
    >
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Sidebar
        view={view}
        navigate={navigate}
        stats={stats}
        state={state}
        activePlaylist={activePlaylist}
        setSelected={setSelected}
        setModal={setModal}
      />
      <div className="workspace">
        <Topbar heading={heading} online={online} />
        <main id="main" tabIndex={-1}>
          {!ready ? (
            <EmptyState
              title={storageError ? 'Let’s get your library open' : 'Opening your space…'}
              description={storageError ?? 'Your saved stories are on their way.'}
              action={
                storageError
                  ? () => {
                      void libraryStore.load().catch((err) => notify(messageOf(err), true));
                    }
                  : undefined
              }
              label="Retry opening library"
            />
          ) : (
            <>
              {storageError && (
                <div className="error-banner" role="alert">
                  <strong>A change could not be saved.</strong>
                  <span>{storageError}</span>
                  <button className="text-button" onClick={() => openSettings('Backup')}>
                    Back up your library
                  </button>
                </div>
              )}
              <BackupScheduler revision={state.revision} onExport={libraryStore.exportBackupFile} />
              {!modal && <ProgressUndo />}
              {!modal && organizationUndo && (
                <OrganizationUndoBanner
                  key={organizationUndo.expectedRevision}
                  receipt={organizationUndo}
                  onUndo={() => libraryStore.undoOrganization(organizationUndo)}
                  onDismiss={libraryStore.dismissOrganizationUndo}
                />
              )}
              {view === 'continue' && (
                <ContinueWatching
                  state={state}
                  query={query}
                  onQuery={setQuery}
                  searchInput={searchInput}
                  onOpen={openMedia}
                  onBrowse={() => navigate('discover')}
                  onSettings={() => openSettings('Watch sites')}
                  pendingIncrements={pendingIncrements}
                  onIncrement={increment}
                />
              )}
              {view === 'continue' && (
                <EpisodeInbox
                  state={state}
                  store={libraryStore}
                  onOpen={(id) => openMedia(state.media[id], true)}
                />
              )}
              {view === 'discover' && (
                <DiscoverView
                  destinationName={browseDestination ? state.playlists.find((list) => list.id === browseDestination)?.name ?? 'Deleted watchlist' : undefined}
                  onFinishAdding={() => navigate('playlist', browseDestination ?? undefined)}
                  query={query}
                  setQuery={setQuery}
                  state={state}
                  stats={stats}
                  watching={watching}
                  navigate={navigate}
                  setSelected={setSelected}
                  setModal={setModal}
                  openMedia={openMedia}
                  card={card}
                  selectionToolbar={selectionToolbar}
                  catalogBrowsing={catalogBrowsing}
                  onChoose={() => setModal('smart-pick')}
                  onSettings={openSettings}
                />
              )}
              {(view === 'library' || view === 'playlist') && (
                <LibraryView
                  onAddTitles={startAddingTitles}
                  onClearFilters={clearLibraryFilters}
                  view={view}
                  heading={heading}
                  playlist={playlist}
                  setEditingPlaylist={setEditingPlaylist}
                  setModal={setModal}
                  randomPick={randomPick}
                  stats={stats}
                  query={query}
                  setQuery={setQuery}
                  searchInput={searchInput}
                  visibleCount={visibleCount}
                  setVisibleCount={setVisibleCount}
                  statusFilter={statusFilter}
                  setStatusFilter={setStatusFilter}
                  librarySort={librarySort}
                  setLibrarySort={setLibrarySort}
                  extraFilters={
                    <>
                    {view === 'playlist' && playlist && <ListsTransfer key={playlist.id} playlistId={playlist.id} />}
                    <SmartFilters
                      state={state}
                      criteria={smartCriteria}
                      onChange={changeSmartCriteria}
                      onSave={(filter) =>
                        libraryStore.applyOrganization({ type: 'saveFilter', filter })
                      }
                      onDelete={(id) =>
                        libraryStore.applyOrganization({ type: 'deleteFilter', id })
                      }
                    />
                    </>
                  }
                  hasExtraFilters={
                    advancedFilters.kind !== 'all' ||
                    !!selectedCategories(advancedFilters).length ||
                    advancedFilters.maxRuntimeMinutes !== null ||
                    advancedFilters.minYear !== null ||
                    advancedFilters.maxYear !== null ||
                    advancedFilters.minUserRating !== null
                  }
                  savedItems={savedItems}
                  card={card}
                  selectionToolbar={selectionToolbar}
                  navigate={navigate}
                />
              )}
              {view === 'playlists' && (
                <PlaylistsView
                  state={state}
                  setSelected={setSelected}
                  setModal={setModal}
                  navigate={navigate}
                />
              )}
              {view === 'history' && (
                <HistoryView
                  state={state}
                  historyCount={historyCount}
                  setHistoryCount={setHistoryCount}
                  navigate={navigate}
                  openMedia={openMedia}
                />
              )}
              {view === 'achievements' && <MilestonesView state={state} metrics={metrics} />}
            </>
          )}
          <footer className="app-footer">
            <span>
              whatsnext<span className="brand-dot">.</span>
            </span>
            <p>Less keeping track. More getting lost in a good story.</p>
          </footer>
        </main>
      </div>
      <div className="notification-stack">
        {toast && <Toast toast={toast} setToast={setToast} />}
        {playlistUndo && (
          <PlaylistUndoToast
            entry={playlistUndo}
            hidden={!!modal}
            onDismiss={(entry) => setPlaylistUndo((current) => current === entry ? null : current)}
            onUndo={async (entry) => {
              try {
                if (!(await libraryStore.undoPlaylistRemoval(entry.receipt)))
                  notify('This playlist changed. Undo is no longer available.', true);
              } catch (error) { notify(messageOf(error), true); }
            }}
          />
        )}
        {activeBadge && !modal && (
          <Celebration
            key={activeBadge.id}
            title={activeBadge.title}
            description={activeBadge.description}
            animated={state.settings.celebrationsEnabled}
            sound={state.settings.soundEnabled}
            onClose={closeCelebration}
          />
        )}
      </div>
      {modal === 'smart-pick' && (
        <SmartPickDialog
          catalogItems={catalogBrowsing.displayCatalog}
          watchlistItems={
            view === 'playlist'
              ? (playlist?.mediaIds ?? []).map((id) => state.media[id]).filter(Boolean)
              : undefined
          }
          watchlistName={playlist?.name}
          initialSource={view === 'discover' ? 'catalog' : view === 'playlist' ? 'watchlist' : 'library'}
          onBrowse={() => {
            setModal(null);
            navigate('discover');
          }}
          state={state}
          lastId={lastPickId}
          onShown={(media) => setLastPickId(media.id)}
          onPicked={(media) => {
            setLastPickId(media.id);
            openMedia(media);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {(modal === 'bulk-status' || modal === 'bulk-remove') && (
        <BulkOrganizationDialog
          mode={modal === 'bulk-status' ? 'status' : 'remove'}
          items={selectedItems}
          state={state}
          playlistId={view === 'playlist' ? activePlaylist : undefined}
          onApply={libraryStore.applyOrganization}
          onDone={() => {
            setSelection({});
            setSelecting(false);
            setModal(null);
            notify(
              modal === 'bulk-remove'
                ? 'Removed from this playlist. Watch history is unchanged.'
                : 'Status updated for the selected titles.',
            );
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'bulk-playlist' && (
        <BulkPlaylistDialog
          initialPlaylistId={browseDestination ?? undefined}
          items={selectedItems}
          state={state}
          onSave={async (destination) => {
            if (state.settings.soundEnabled) primeSound();
            await libraryStore.addSelection(selectedItems, destination);
            setSelection({});
            setSelecting(false);
            notify('Selected titles are in the playlist. Existing watch progress is unchanged.');
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'settings' && (
        <SettingsDialog
          revision={ready ? state.revision : undefined}
          initialCategory={settingsCategory}
          settings={state.settings}
          token={token}
          onToken={(value) => {
            clearCatalogCache();
            completedRequest.current = '';
            discoverPosition.current = { query: '', visibleCount: CATALOG_BATCH_SIZE, top: 0 };
            setToken(value);
            setPage(0);
            setCatalog([]);
            setNextPage(null);
            setRetry((n) => n + 1);
            setSelection({});
            setSelecting(false);
            if (!value && source === 'tmdb') {
              setSource('tvmaze');
              catalogBrowsing.setCategories([]);
              catalogBrowsing.setCategoryMatch('any');
              if (sort === 'trending') setSort('popular');
            }
            if (!value && kind === 'movie') setKind('all');
          }}
          onSettings={(patch) => libraryStore.dispatch({ type: 'updateSettings', patch })}
          onExport={libraryStore.exportBackupFile}
          onImport={async (file, signal, previewRevision) => {
            importingBackup.current = true;
            try {
              await libraryStore.importBackup(file, signal, previewRevision);
              skipCelebrations.current = true;
            } finally {
              importingBackup.current = false;
            }
            setCelebrationQueue([]);
            setSelection({});
            setSelecting(false);
          }}
          onClose={() => {
            setSettingsCategory('Appearance');
            setModal(null);
          }}
        />
      )}
      {(modal === 'new-playlist' || modal === 'edit-playlist') && (
        <PlaylistEditor
          playlist={modal === 'edit-playlist' ? editingPlaylist : undefined}
          onSave={async (name, description, color) => {
            if (state.settings.soundEnabled) primeSound();
            if (modal === 'edit-playlist' && editingPlaylist)
              await libraryStore.dispatch({
                type: 'updatePlaylist',
                id: editingPlaylist.id,
                name,
                description,
                color,
              });
            else {
              const id = `list:${crypto.randomUUID()}`;
              await libraryStore.dispatch({
                type: 'createPlaylist',
                id,
                name,
                description,
                color,
                ...(selected ? { media: selected } : {}),
              });
              navigate('playlist', id);
            }
            notify('Playlist saved.');
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'custom' && (
        <CustomEditor
          onSave={async (media) => {
            await libraryStore.dispatch({
              type: 'addMedia',
              media,
              playlistId:
                view === 'discover' && browseDestination ? browseDestination : view === 'playlist' && playlist
                  ? playlist.id
                  : state.playlists.some((p) => p.id === 'watch-later')
                    ? 'watch-later'
                    : undefined,
            });
            notify(`${media.title} is in your library.`);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'list-picker' && selected && (
        <ListPicker
          media={selected}
          state={state}
          onToggle={async (playlistId, checked) => {
            if (checked)
              await libraryStore.dispatch({ type: 'addMedia', media: selected, playlistId });
            else {
              const id = resolveMediaId(libraryStore.getSnapshot().state, selected);
              if (id)
                await libraryStore.dispatch({
                  type: 'removeFromPlaylist',
                  playlistId,
                  mediaId: id,
                });
            }
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'detail' && selected && (
        <DetailDialog
          key={selected.id}
          media={selected}
          episodePanelInitiallyOpen={detailEpisodes}
          episodePanel={
            selectedId ? (
              <EpisodePanel state={state} media={state.media[selectedId]} store={libraryStore} />
            ) : undefined
          }
          progress={getProgress(state, selectedId ?? selected.id)}
          progressKey={selectedId}
          token={token}
          progressToken={progressVersion(state, selected).token}
          onSave={saveProgress}
          onEnrich={(media) => {
            if (resolveMediaId(libraryStore.getSnapshot().state, media))
              void libraryStore
                .dispatch({ type: 'refreshMedia', media })
                .catch((err) => notify(messageOf(err), true));
          }}
          onLists={() => setModal('list-picker')}
          onMerge={
            selectedId && Object.keys(state.media).length > 1
              ? () => {
                  setMergeId('');
                  setMergeQuery('');
                  setModal('merge');
                }
              : undefined
          }
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'delete-playlist' && editingPlaylist && (
        <MutationDialog
          title={`Delete “${editingPlaylist.name}”?`}
          confirmLabel="Delete playlist"
          busyLabel="Deleting…"
          cancelLabel="Keep playlist"
          danger
          onClose={() => setModal(null)}
          onCommit={() => libraryStore.dispatch({ type: 'deletePlaylist', id: editingPlaylist.id })}
          onDone={() => {
            notify('Playlist removed. Your watch history is safe.');
            navigate('playlists');
            setModal(null);
          }}
        >
          <p>
            This removes the playlist. Every title, watch record, and milestone stays in your
            library.
          </p>
        </MutationDialog>
      )}
      {modal === 'merge' && selectedId && (
        <MutationDialog
          title="Link two records of the same title"
          confirmLabel="Link these records"
          busyLabel="Linking…"
          disabled={!mergeId}
          onClose={() => setModal('detail')}
          onCommit={() =>
            libraryStore.dispatch({ type: 'mergeMedia', keepId: selectedId, removeId: mergeId })
          }
          onDone={() => {
            notify('Records linked. All playlists now share this title’s progress.');
            setModal(null);
          }}
        >
          <p>
            Keep <strong>{state.media[selectedId].title}</strong> as the main record. The other
            title's playlists and history will point here, keeping the furthest progress. Only link
            titles you know are the same series or movie.
          </p>
          <label>
            Search duplicate titles
            <input
              type="search"
              value={mergeQuery}
              onChange={(event) => {
                setMergeQuery(event.target.value);
                setMergeId('');
              }}
              placeholder="Search your library"
            />
          </label>
          <p className="helper">
            Similar titles appear first. Nothing is linked until you choose and confirm a record.
          </p>
          <label>
            Duplicate title
            <select value={mergeId} onChange={(e) => setMergeId(e.target.value)}>
              <option value="">Choose a title…</option>
              {duplicateCandidates(
                Object.values(state.media),
                state.media[selectedId],
                mergeQuery,
              ).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} · {m.year ?? 'Year unknown'} · {m.kind} · {m.provider}
                </option>
              ))}
            </select>
          </label>
          <p className="helper">
            Different anime seasons and remakes should stay separate. Export a backup in Settings
            before merging if you might want to undo it.
          </p>
        </MutationDialog>
      )}
    </div>
  );
}

import { compareCatalog } from '../core/catalog-order';
import { catalogGenres, matchesCategories } from '../core/catalog-genres';
import { messageOf } from '../core/errors';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Media } from '../core/types';
import { resolveMediaId } from '../core/model';
import { appendCatalog, CATALOG_BATCH_SIZE, nextVisibleCount } from '../core/catalog-browsing';
import { visibleCatalogCard } from '../core/catalog-scroll-anchor';
import { invalidateCatalogResponses, searchCatalog } from '../catalog';
import type { View, Sort, Modal } from '../app-types';
import type { LibraryState } from '../core/types';

function useDebounced(value: string) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value.trim()), 300);
    return () => clearTimeout(timer);
  }, [value]);
  return debounced;
}

export function useCatalogBrowsing({
  view,
  ready,
  modal,
  state,
}: {
  view: View;
  ready: boolean;
  modal: Modal;
  state: LibraryState;
}) {
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query);
  const searchInput = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<'all' | 'tv' | 'anime' | 'movie'>('all');
  const [source, setSource] = useState<'tvmaze' | 'tmdb'>('tvmaze');
  const [sort, setSort] = useState<Sort>('popular');
  const [categories, setCategories] = useState<string[]>([]);
  const [categoryMatch, setCategoryMatch] = useState<'any' | 'all'>('any');
  const [scanPaused, setScanPaused] = useState(false);
  const [token, setToken] = useState('');
  const [catalog, setCatalog] = useState<Media[]>([]);
  const [page, setPage] = useState(0);
  const completedRequest = useRef('');
  const discoverPosition = useRef({ query: '', visibleCount: CATALOG_BATCH_SIZE, top: 0 });
  const restoreDiscover = useRef(false);
  const catalogGrid = useRef<HTMLDivElement>(null);
  const catalogSentinel = useRef<HTMLDivElement>(null);
  const lastAutomaticRequest = useRef(0);
  const scrollAnchor = useRef<{
    id: string;
    top: number;
    scrollTop: number;
    renderedIds: Set<string>;
  } | null>(null);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const attemptedRetry = useRef(0);
  const [visibleCount, setVisibleCount] = useState(24);
  const catalogKey = `${source}|${kind}|${debounced}|${sort}|${token ? 'connected' : 'anonymous'}`;
  const resultKey = useRef('');
  // The request key advances at fetch start. The displayed result scope only
  // advances when that scope settles, so old results cannot masquerade as new.
  const [resolvedCatalogKey, setResolvedCatalogKey] = useState(catalogKey);
  const catalogTransitioning = query.trim() !== debounced || resolvedCatalogKey !== catalogKey;
  useEffect(() => {
    if (view !== 'discover' || !ready || query.trim() !== debounced) {
      setLoading(false);
      return;
    }
    if (attemptedRetry.current !== retry) {
      invalidateCatalogResponses();
      attemptedRetry.current = retry;
    }
    const controller = new AbortController();
    const changed = resultKey.current !== catalogKey;
    const requestedPage = changed ? 0 : page;
    const requestKey = `${catalogKey}|${requestedPage}|${retry}`;
    if (!changed && completedRequest.current === requestKey) {
      setLoading(false);
      return;
    }
    if (changed) {
      setCatalog([]);
      setVisibleCount(24);
      setPage(0);
      setNextPage(null);
      setNotice('');
      setScanPaused(false);
      resultKey.current = catalogKey;
      scrollAnchor.current = null;
      lastAutomaticRequest.current = 0;
    }
    setLoading(true);
    setCatalogError('');
    void searchCatalog({
      source,
      kind,
      query: debounced,
      sort,
      page: requestedPage,
      token,
      signal: controller.signal,
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        const existingIds = new Set(catalog.map((item) => item.id));
        if (
          requestedPage > 0 &&
          result.items.length > 0 &&
          result.items.every((item) => existingIds.has(item.id))
        )
          throw new Error(
            'The catalog repeated the previous titles instead of advancing. Your loaded titles are kept. Try again or change the filters.',
          );
        setCatalog((current) => appendCatalog(requestedPage === 0 ? [] : current, result.items));
        completedRequest.current = requestKey;
        if (result.nextPage !== null && result.nextPage <= requestedPage)
          throw new Error('The catalog did not advance. Please try again.');
        setNextPage(result.nextPage);
        setNotice(result.notice);
        setResolvedCatalogKey(catalogKey);
        if (requestedPage > 0) setVisibleCount((n) => n + 24);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setCatalogError(messageOf(err, 'The catalog could not be reached.'));
          setNextPage(null);
          setResolvedCatalogKey(catalogKey);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [catalogKey, page, retry, ready, view, token, query, debounced]);

  // Categories are local metadata filters, not provider request parameters.
  // Keep loaded pages and in-flight requests while users combine checkboxes.
  useEffect(() => {
    setScanPaused(false);
    setVisibleCount(CATALOG_BATCH_SIZE);
    scrollAnchor.current = null;
  }, [categories, categoryMatch]);

  const genreOptions = useMemo(() => catalogGenres(source, catalog, categories, kind), [source, catalog, categories, kind]);
  const displayCatalog = useMemo(() => {
    const items = catalog.filter((item) => matchesCategories(item, categories, categoryMatch));
    // Preserve the provider's relevance/catalog order for the default choice.
    if (sort !== 'popular' && sort !== 'trending') items.sort((a, b) => compareCatalog(a, b, sort));
    return items;
  }, [catalog, sort, categories, categoryMatch]);

  // Retain old DOM nodes in the very first render of an earlier-sorting page.
  // Growing the prefix only in a layout effect is too late: React would already
  // have removed the focused card, and recreating it cannot preserve focus.
  const retainedVisibleCount = scrollAnchor.current
    ? displayCatalog.reduce(
        (count, item, index) =>
          scrollAnchor.current!.renderedIds.has(resolveMediaId(state, item) ?? item.id)
            ? Math.max(count, index + 1)
            : count,
        visibleCount,
      )
    : visibleCount;

  useLayoutEffect(() => {
    if (view !== 'discover') return;
    if (restoreDiscover.current) {
      restoreDiscover.current = false;
      window.scrollTo({ top: discoverPosition.current.top, behavior: 'instant' });
    }
    if (loading) return;
    const anchor = scrollAnchor.current;
    if (anchor) {
      // A locally sorted page may insert titles before the current viewport.
      // Retain enough cards to keep that anchor rendered, without discarding old pages.
      const retainedIndex = displayCatalog.reduce(
        (last, item, index) =>
          anchor.renderedIds.has(resolveMediaId(state, item) ?? item.id) ? index : last,
        -1,
      );
      if (retainedIndex >= visibleCount) {
        setVisibleCount(retainedIndex + 1);
        return;
      }
    }
    // Retain a pending anchor while a dialog covers the grid; restore it on close.
    if (modal) return;
    // Automatic loading must never move keyboard focus or pull a scrolling user back.
    const preserveAnchor = anchor && !modal && Math.abs(window.scrollY - anchor.scrollTop) < 2;
    if (anchor) {
      const item = [
        ...(catalogGrid.current?.querySelectorAll<HTMLElement>('[data-media-id]') ?? []),
      ].find((element) => element.dataset.mediaId === anchor.id);
      if (item && preserveAnchor)
        window.scrollBy({
          top: item.getBoundingClientRect().top - anchor.top,
          behavior: 'instant',
        });
      scrollAnchor.current = null;
    }
  }, [view, visibleCount, displayCatalog, loading, catalogError, modal, state]);
  const revealNextCatalogBatch = () => {
    if (loading || catalogError || scanPaused || query.trim() !== debounced) return;
    const grid = catalogGrid.current;
    const cards = [
      ...(grid?.querySelectorAll<HTMLElement>('[data-media-id]') ?? []),
    ];
    const anchor = grid ? visibleCatalogCard(grid, cards) : undefined;
    if (anchor)
      scrollAnchor.current = {
        id: anchor.dataset.mediaId!,
        top: anchor.getBoundingClientRect().top,
        scrollTop: window.scrollY,
        // Keep every rendered ID: even provider-ordered pages can update genres
        // and reveal earlier matches when a category filter is active.
        renderedIds: new Set(cards.map((item) => item.dataset.mediaId!)),
      };
    if (visibleCount < displayCatalog.length)
      setVisibleCount((count) => nextVisibleCount(count, displayCatalog.length));
    else if (nextPage !== null) {
      lastAutomaticRequest.current = Date.now();
      setPage(nextPage);
    }
  };
  useEffect(() => {
    const sentinel = catalogSentinel.current;
    if (
      !sentinel ||
      view !== 'discover' ||
      !ready ||
      modal ||
      loading ||
      catalogError ||
      scanPaused ||
      catalogTransitioning ||
      (source === 'tmdb' && !token) ||
      (visibleCount >= displayCatalog.length && nextPage === null)
    )
      return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const rect = sentinel.getBoundingClientRect();
      const nearEnd = rect.top <= window.innerHeight + 700 && rect.bottom >= 0;
      if (!nearEnd) {
        clearTimeout(timer);
        timer = undefined;
        return;
      }
      if (timer !== undefined) return;
      // Reveal cached cards promptly. Provider calls are paced, especially when an
      // anime result scans several sparse TVmaze pages. Errors require explicit retry.
      const delay =
        visibleCount < displayCatalog.length
          ? 100
          : Math.max(
              100,
              (kind === 'anime' && source === 'tvmaze' ? 3000 : categories.length ? 1500 : 650) -
                (Date.now() - lastAutomaticRequest.current),
            );
      timer = setTimeout(() => {
        timer = undefined;
        const latest = sentinel.getBoundingClientRect();
        if (latest.top <= window.innerHeight + 700 && latest.bottom >= 0) revealNextCatalogBatch();
      }, delay);
    };
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(schedule, { rootMargin: '700px 0px' });
    observer?.observe(sentinel);
    // The scroll listener also cancels a pending preload when the user scrolls away.
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [
    view,
    ready,
    modal,
    loading,
    catalogError,
    query,
    debounced,
    source,
    token,
    kind,
    visibleCount,
    catalog.length,
    categories,
    categoryMatch,
    scanPaused,
    catalogTransitioning,
    nextPage,
    displayCatalog,
  ]);

  const switchCatalog = (nextSource: typeof source, nextKind: typeof kind = kind) => {
    setSource(nextSource);
    setKind(nextSource === 'tvmaze' && nextKind === 'movie' ? 'all' : nextKind);
    setCategories([]);
    setCategoryMatch('any');
    setPage(0);
    if (nextSource === 'tvmaze' && sort === 'trending') setSort('popular');
  };
  const switchCatalogType = (nextKind: typeof kind) => {
    // Movies need TMDB. A connected TMDB choice remains active when browsing
    // other types; an unconnected setup can return directly to TVmaze.
    const nextSource = nextKind === 'movie' ? 'tmdb'
      : source === 'tmdb' && !token ? 'tvmaze' : source;
    switchCatalog(nextSource, nextKind);
  };

  const backToCatalog = () => {
    searchInput.current?.focus({ preventScroll: true });
    searchInput.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  };

  return {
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
    categories,
    categoryMatch,
    setCategories,
    setCategoryMatch,
    genreOptions,
    scanPaused,
    setScanPaused,
    token,
    setToken,
    catalog,
    setCatalog,
    page,
    setPage,
    completedRequest,
    discoverPosition,
    restoreDiscover,
    catalogGrid,
    nextPage,
    setNextPage,
    loading,
    catalogError,
    catalogTransitioning,
    notice,
    setRetry,
    visibleCount: retainedVisibleCount,
    setVisibleCount,
    displayCatalog,
    catalogSentinel,
    switchCatalog,
    switchCatalogType,
    backToCatalog,
  };
}

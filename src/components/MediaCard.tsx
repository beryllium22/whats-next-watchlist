import { Check, Film, Plus, Star, ArrowUp, ArrowDown, Info, X } from 'lucide-react';
import { memo, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './media-preview.css';
import { progressPresentation } from '../core/progress-presentation';
import type { Media, WatchProgress } from '../core/types';

export const STATUS_LABELS: Record<WatchProgress['status'], string> = {
  planned: 'Plan to watch',
  watching: 'Watching',
  completed: 'Completed',
  on_hold: 'On hold',
  dropped: 'Dropped',
};
export const KIND_LABELS: Record<Media['kind'], string> = {
  tv: 'Series',
  anime: 'Anime',
  movie: 'Movie',
  custom: 'Custom',
};
export const PROVIDER_LABELS: Record<Media['provider'], string> = {
  tvmaze: 'TVmaze',
  tmdb: 'TMDB',
  custom: 'Custom',
};

export const MediaCard = memo(function MediaCard({
  media,
  actionMedia = media,
  progress,
  onOpen,
  onAdd,
  onIncrement,
  incrementPending = false,
  onMove,
  onRemove,
  saved,
  addDestination = 'Watch later',
}: {
  media: Media;
  /** Preserve the catalog candidate and its provider aliases when acting on a saved title. */
  actionMedia?: Media;
  progress?: WatchProgress;
  saved: boolean;
  addDestination?: string;
  onOpen: (media: Media) => void;
  onAdd: (media: Media) => void;
  onRemove?: (media: Media) => void;
  onIncrement?: (media: Media) => void;
  incrementPending?: boolean;
  onMove?: (media: Media, direction: -1 | 1) => void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const infoRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pointerFocus = useRef(false);
  const suppressFocus = useRef(false);
  const keyboardPreview = useRef(false);
  const previewId = useId();
  const [preview, setPreview] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const clearTimers = () => { clearTimeout(hoverTimer.current); clearTimeout(closeTimer.current); };
  const closePreview = () => { clearTimers(); setPreview(null); };
  const openPreview = () => {
    clearTimers();
    const box = cardRef.current?.getBoundingClientRect();
    if (!box) return false;
    const margin = 12, gap = 10;
    const width = Math.min(340, window.innerWidth - margin * 2);
    const maxHeight = Math.min(320, window.innerHeight - margin * 2);
    let left: number, top: number, availableHeight = maxHeight;
    if (window.innerWidth - box.right >= width + gap + margin) {
      left = box.right + gap;
      top = Math.max(margin, Math.min(box.top, window.innerHeight - maxHeight - margin));
    } else if (box.left >= width + gap + margin) {
      left = box.left - width - gap;
      top = Math.max(margin, Math.min(box.top, window.innerHeight - maxHeight - margin));
    } else {
      const above = box.top - gap - margin;
      const below = window.innerHeight - box.bottom - gap - margin;
      if (Math.max(above, below) < 100) return false;
      availableHeight = Math.min(maxHeight, Math.max(above, below));
      left = Math.max(margin, Math.min(box.left, window.innerWidth - width - margin));
      top = below >= above ? box.bottom + gap : box.top - gap - availableHeight;
    }
    window.dispatchEvent(new CustomEvent('whats-next-title-preview', { detail: previewId }));
    setPreview({ top, left, width, maxHeight: availableHeight });
    return true;
  };
  const scheduleClose = () => {
    clearTimeout(hoverTimer.current);
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      const focused = document.activeElement;
      if (!cardRef.current?.contains(focused) && !panelRef.current?.contains(focused)) setPreview(null);
    }, 160);
  };
  useEffect(() => () => clearTimers(), []);
  useEffect(() => {
    if (!preview) return;
    const dismiss = () => closePreview();
    const outside = (event: PointerEvent) => {
      if (!cardRef.current?.contains(event.target as Node) && !panelRef.current?.contains(event.target as Node)) closePreview();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      const inPanel = panelRef.current?.contains(document.activeElement);
      closePreview();
      if (inPanel) { suppressFocus.current = true; infoRef.current?.focus({ preventScroll: true }); suppressFocus.current = false; }
    };
    const otherPreview = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== previewId) closePreview();
    };
    const scroll = (event: Event) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      // Focusing an offscreen Info button can queue a scroll event after focus.
      // Keep a keyboard-owned preview anchored through that browser scroll,
      // rather than immediately dismissing the panel we just opened.
      if (keyboardPreview.current && (document.activeElement === infoRef.current || panelRef.current?.contains(document.activeElement))) {
        const button = infoRef.current?.getBoundingClientRect();
        if (button && button.bottom > 0 && button.top < window.innerHeight) { openPreview(); return; }
      }
      closePreview();
    };
    const wheel = (event: WheelEvent) => { if (!panelRef.current?.contains(event.target as Node)) closePreview(); };
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('wheel', wheel, { passive: true });
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('whats-next-title-preview', otherPreview);
    return () => {
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('wheel', wheel);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('whats-next-title-preview', otherPreview);
    };
  }, [preview, previewId]);
  const presentation = progress ? progressPresentation(media, progress) : null;
  const providerLabel = PROVIDER_LABELS[media.provider];
  return (
    <article ref={cardRef} className="media-card" data-testid="media-card" data-media-id={media.id}
      onPointerEnter={event => {
        if (event.pointerType !== 'mouse') return;
        clearTimers();
        hoverTimer.current = setTimeout(() => { keyboardPreview.current = false; openPreview(); }, 350);
      }}
      onPointerLeave={scheduleClose}
      onClickCapture={event => { if (cardRef.current?.contains(event.target as Node) && !infoRef.current?.contains(event.target as Node)) closePreview(); }}
      onBlur={event => {
        if (!cardRef.current?.contains(event.relatedTarget as Node) && !panelRef.current?.contains(event.relatedTarget as Node)) scheduleClose();
      }}>
      {preview && createPortal(<div ref={panelRef} id={previewId} role="region" aria-label={`Preview of ${media.title}`}
        className="media-preview-panel" style={preview}
        onPointerEnter={() => clearTimers()} onPointerLeave={scheduleClose}
        onBlur={event => { if (!panelRef.current?.contains(event.relatedTarget as Node) && !cardRef.current?.contains(event.relatedTarget as Node)) scheduleClose(); }}>
        <div className="media-preview-heading"><strong>{media.title}</strong><button type="button" className="icon-button" aria-label={`Close preview of ${media.title}`} onClick={() => { closePreview(); suppressFocus.current = true; infoRef.current?.focus({ preventScroll: true }); suppressFocus.current = false; }}><X size={16}/></button></div>
        <p className="media-preview-meta">{KIND_LABELS[media.kind]} · {media.year || 'Year unknown'}{media.runtimeMinutes ? ` · ${media.runtimeMinutes} min${media.kind === 'movie' ? '' : ' / episode'}` : ''}</p>
        {media.totalEpisodes !== undefined && <p>{media.totalEpisodes} episodes{media.totalSeasons !== undefined ? ` · ${media.totalSeasons} seasons` : ''}</p>}
        {media.genres.length > 0 && <p className="media-preview-genres">{media.genres.join(' · ')}</p>}
        {media.showType && <p>{media.showType} · show type</p>}
        {media.rating !== undefined && <p>{providerLabel}: {media.rating.toFixed(1)} / 10{media.ratingCount ? ` · ${media.ratingCount.toLocaleString()} votes` : ''}</p>}
        <details><summary>Synopsis</summary><p>{media.description || 'No synopsis available for this title.'}</p></details>
        <button type="button" className="button secondary small" onClick={() => { suppressFocus.current = true; infoRef.current?.focus({ preventScroll: true }); suppressFocus.current = false; closePreview(); onOpen(actionMedia); }}>Open title details</button>
      </div>, document.body)}
      <div className="poster-wrap">
        <button className="poster-button" onClick={() => onOpen(actionMedia)} aria-label={`View ${media.title}`}>
          {media.imageUrl ? (
            <img
              src={media.imageUrl}
              alt=""
              loading="lazy"
              decoding="async"
              onError={(e) => {
                e.currentTarget.hidden = true;
              }}
            />
          ) : null}
          <div className="poster-placeholder">
            <Film size={32} strokeWidth={1.3} />
            <span>{media.title}</span>
          </div>
        </button>
        {media.rating !== undefined && (
          <span className="rating-badge" title={`${providerLabel} rating out of 10`}>
            <Star size={12} fill="currentColor" />
            {media.rating.toFixed(1)}
          </span>
        )}
        <button
          className={`quick-add ${saved ? 'is-saved' : ''}`}
          aria-label={
            saved
              ? `Manage playlists for ${media.title}`
              : `Add ${media.title} to ${addDestination}`
          }
          title={saved ? 'Manage playlists' : `Add to ${addDestination}`}
          onClick={() => onAdd(actionMedia)}
        >
          {saved ? <Check size={19} /> : <Plus size={20} />}
        </button>
        {progress && (
          <span className={`status-badge status-${progress.status}`}>
            {progress.status === 'completed' && <Check size={12} />}{' '}
            {STATUS_LABELS[progress.status]}
          </span>
        )}
      </div>
      <button className="title-button" onClick={() => onOpen(actionMedia)}>
        {media.title}
      </button>
      <div className="card-meta">
        <span>{media.year || 'Year unknown'}</span>
        <span className="dot" />
        <span>{KIND_LABELS[media.kind]}</span>
        <button ref={infoRef} type="button" className="card-info-button" aria-label={`Info preview for ${media.title}`} aria-expanded={!!preview} aria-controls={preview ? previewId : undefined} aria-describedby={`${previewId}-hint`}
          onPointerDown={() => { pointerFocus.current = true; }}
          onFocus={() => { if (!pointerFocus.current && !suppressFocus.current) { keyboardPreview.current = true; openPreview(); } }}
          onBlur={() => { pointerFocus.current = false; }}
          onPointerCancel={() => { pointerFocus.current = false; }}
          onClick={() => {
            keyboardPreview.current = !pointerFocus.current;
            pointerFocus.current = false;
            if (preview) closePreview();
            else if (!openPreview()) onOpen(actionMedia);
          }}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' && preview) {
              event.preventDefault(); panelRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
            }
          }}><Info size={15}/><span>Info</span></button>
        <span id={`${previewId}-hint`} className="visually-hidden">Preview metadata. Press Arrow Down to enter the preview; Escape closes it.</span>
      </div>
      {progress && presentation && progress.status !== 'planned' && (
        <div className="card-progress">
          {presentation.percent !== null && (
            <div
              className="progress-track"
              role="progressbar"
              aria-label={`${media.title} progress`}
              aria-valuenow={presentation.percent}
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuetext={presentation.label}
            >
              <i style={{ width: `${presentation.percent}%` }} />
            </div>
          )}
          <span>{presentation.label}</span>
          {onIncrement && media.kind !== 'movie' && progress.status !== 'completed' && (
            <button
              className="episode-increment"
              onClick={() => {
                if (!incrementPending) onIncrement(actionMedia);
              }}
              aria-disabled={incrementPending}
              aria-label={`${incrementPending ? 'Saving…' : '+1 episode'}, ${media.title}`}
              disabled={progress.episodesWatched >= 1000000}
            >
              <span aria-hidden="true">{incrementPending ? 'Saving…' : '+1'}</span>
            </button>
          )}
        </div>
      )}
      {onRemove && (
        <button
          className="text-button card-remove"
          onClick={() => onRemove(actionMedia)}
          aria-label={`Remove ${media.title} from this playlist`}
        >
          Remove from list
        </button>
      )}
      {onMove && (
        <div className="reorder">
          <button onClick={() => onMove(actionMedia, -1)} aria-label={`Earlier, ${media.title}`}>
            <ArrowUp size={13} />
            Earlier
          </button>
          <button onClick={() => onMove(actionMedia, 1)} aria-label={`Later, ${media.title}`}>
            <ArrowDown size={13} />
            Later
          </button>
        </div>
      )}
    </article>
  );
});

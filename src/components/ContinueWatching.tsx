import { AutoReveal } from './AutoReveal';
import { messageOf } from '../core/errors';
import { useMemo, useState } from 'react';
import type { RefObject } from 'react';
import { ExternalLink, Film, Pencil, Play, Plus, Search } from 'lucide-react';
import type { LibraryState, Media } from '../core/types';
import { getProgress } from '../core/model';
import { isIncrementPending } from '../core/increment-pending';
import { bookmarkText, continueWatching, preferredWatchLink } from '../core/workflows';
import './workflows.css';

export function ContinueWatching({
  state,
  query,
  onQuery,
  searchInput,
  onOpen,
  onBrowse,
  onSettings,
  onIncrement,
  pendingIncrements,
}: {
  state: LibraryState;
  query: string;
  onQuery: (value: string) => void;
  searchInput?: RefObject<HTMLInputElement | null>;
  onOpen: (media: Media) => void;
  onBrowse: () => void;
  onSettings: () => void;
  onIncrement: (media: Media) => Promise<void>;
  pendingIncrements: ReadonlySet<string>;
}) {
  const items = useMemo(() => continueWatching(state, query), [state, query]);
  const [limit, setLimit] = useState(24);
  const [error, setError] = useState('');
  return (
    <section className="continue-page" aria-label="Continue watching">
      <div className="page-title">
        <div>
          <span className="eyebrow">PICK UP AT YOUR OWN PACE</span>
          <h1>Continue watching</h1>
          <p>Your saved place, notes, and preferred watch site. No searching through playlists.</p>
        </div>
        <button className="button secondary" onClick={onSettings}>
          Manage watch sites
        </button>
      </div>
      <div className="search-box">
        <Search size={18} />
        <input
          ref={searchInput}
          type="search"
          aria-label="Search currently watching"
          aria-keyshortcuts="Control+/ Meta+/"
          placeholder="Find a show you're watching…"
          value={query}
          onChange={(e) => {
            onQuery(e.target.value);
            setLimit(24);
          }}
        />
        <kbd aria-hidden="true">Ctrl/⌘ + /</kbd>
      </div>
      <p className="helper">
        Links open in your browser, without changing progress or automatically seeking to your
        bookmark.
      </p>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {!items.length ? (
        <div className="empty-state">
          <Play size={30} />
          <h2>{query ? 'No watching titles match' : 'Your next episode starts here'}</h2>
          <p>
            {query
              ? 'Try another title or clear the search.'
              : 'Save a title and set its status to Watching. Your bookmark and watch-site shortcut will appear here.'}
          </p>
          <button className="button primary" onClick={query ? () => onQuery('') : onBrowse}>
            {query ? 'Clear search' : 'Find a title'}
          </button>
        </div>
      ) : (
        <>
          <div className="results-caption">
            <span>{items.length} currently watching</span>
            <span>Most recently updated first</span>
          </div>
          <div className="resume-grid">
            {items.slice(0, limit).map((media) => {
              const progress = getProgress(state, media.id);
              const pending = isIncrementPending(state, media, pendingIncrements);
              const link = preferredWatchLink(state, media);
              return (
                <article className="resume-card" key={media.id} data-testid="resume-card">
                  <button
                    className="resume-art"
                    onClick={() => onOpen(media)}
                    aria-label={`Edit progress for ${media.title}`}
                  >
                    <Film size={26} />
                    {media.imageUrl && (
                      <img
                        src={media.imageUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        onError={(e) => {
                          e.currentTarget.hidden = true;
                        }}
                      />
                    )}
                  </button>
                  <div className="resume-copy">
                    <h2>{media.title}</h2>
                    <p className="resume-bookmark">{bookmarkText(media, progress)}</p>
                    {media.kind !== 'movie' && (
                      <p className="helper">
                        {progress.episodesWatched}
                        {media.totalEpisodes ? ` / ${media.totalEpisodes}` : ''}{' '}
                        {media.kind === 'custom'
                          ? !media.totalEpisodes && progress.episodesWatched === 1
                            ? 'part logged'
                            : 'parts logged'
                          : !media.totalEpisodes && progress.episodesWatched === 1
                            ? 'episode logged'
                            : 'episodes logged'}
                      </p>
                    )}
                    {progress.notes && (
                      <p className="resume-notes" title={progress.notes}>
                        {progress.notes}
                      </p>
                    )}
                    <div className="resume-actions">
                      {link ? (
                        <a
                          className="button primary small"
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={link.origin}
                        >
                          {link.label}
                          <span className="visually-hidden"> for {media.title}</span>
                          <ExternalLink size={14} />
                        </a>
                      ) : (
                        <button className="button secondary small" onClick={onSettings}>
                          Choose a preferred site
                          <span className="visually-hidden"> for {media.title}</span>
                        </button>
                      )}
                      <button className="button secondary small" onClick={() => onOpen(media)}>
                        <Pencil size={14} />
                        Edit progress<span className="visually-hidden"> for {media.title}</span>
                      </button>
                      {media.kind !== 'movie' && (
                        <button
                          className="button secondary small"
                          aria-disabled={pending || progress.episodesWatched >= 1000000}
                          aria-label={`${pending ? 'Saving…' : media.kind === 'custom' ? '+1 part' : '+1 episode'}, ${media.title}`}
                          title="Adds one to the logged count. Edit progress to update the season, episode, or paused minute."
                          onClick={() => {
                            if (pending || progress.episodesWatched >= 1000000) return;
                            setError('');
                            void onIncrement(media).catch((err) =>
                              setError(messageOf(err, 'The count could not be saved.')),
                            );
                          }}
                        >
                          <Plus size={14} />
                          {pending ? 'Saving…' : media.kind === 'custom' ? '+1 part' : '+1 episode'}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          <AutoReveal
            shown={limit}
            total={items.length}
            onReveal={() => setLimit((n) => Math.min(items.length, n + 24))}
          />
        </>
      )}
    </section>
  );
}

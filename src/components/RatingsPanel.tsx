import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isImdbId, RatingsError } from '../catalog/ratings';
import type { RatingsResult } from '../catalog/ratings';
import {
  getRatingSessionKey,
  subscribeRatingSession,
  setRatingSessionKey,
  loadSessionRatings,
} from '../catalog/rating-session';
import './ratings.css';

export function RatingsPanel({ imdbId }: { imdbId?: string }) {
  const apiKey = useSyncExternalStore(subscribeRatingSession, getRatingSessionKey);
  const [result, setResult] = useState<RatingsResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    setResult(null);
    setError('');
    setBusy(false);
    return () => request.current?.abort();
  }, [imdbId, apiKey]);
  const reset = () => {
    request.current?.abort();
    request.current = null;
    setRatingSessionKey('');
    setResult(null);
    setError('');
    setBusy(false);
  };
  const lookup = async () => {
    if (!isImdbId(imdbId) || busy) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const next = await loadSessionRatings(imdbId, controller.signal);
      if (!controller.signal.aborted) setResult(next);
    } catch (err) {
      if (!controller.signal.aborted)
        setError(err instanceof RatingsError ? err.message : 'Ratings are unavailable right now.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <section className="ratings-panel" aria-label="More ratings">
      <h3>More ratings</h3>
      <p className="helper">
        Compare available scores via OMDb. These sources use different scales and audiences; scores
        are not combined.
      </p>
      {!isImdbId(imdbId) ? (
        <p className="helper">
          No verified IMDb link is available for this title. Extra ratings are not matched by title
          alone.
        </p>
      ) : (
        <>
          <a
            href={`https://www.imdb.com/title/${imdbId}/`}
            target="_blank"
            rel="noopener noreferrer"
          >
            View this title on IMDb
          </a>
          <details className="ratings-setup">
            <summary>Optional OMDb ratings</summary>
            <p className="helper">
              Bring your own{' '}
              <a
                href="https://www.omdbapi.com/apikey.aspx"
                target="_blank"
                rel="noopener noreferrer"
              >
                OMDb key
              </a>
              . The free plan currently allows 1,000 requests a day. Your key stays only in memory
              for this app window and is forgotten when it closes or reloads. Loading sends this
              title’s IMDb ID and your key directly to OMDb over HTTPS. OMDb requires the key in the
              request URL, so network diagnostics may show it.
            </p>
            <label>
              OMDb API key
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                maxLength={64}
                value={apiKey}
                onChange={(event) => {
                  request.current?.abort();
                  request.current = null;
                  setBusy(false);
                  setResult(null);
                  setError('');
                  setRatingSessionKey(event.target.value);
                }}
                placeholder="Your own API key"
              />
            </label>
            <div className="inline-actions">
              <button
                className="button secondary small"
                type="button"
                disabled={busy || !apiKey.trim()}
                onClick={() => void lookup()}
              >
                {busy ? 'Loading ratings…' : 'Load ratings'}
              </button>
              <button
                className="text-button"
                type="button"
                disabled={!apiKey && !result && !busy}
                onClick={reset}
              >
                Forget key and ratings
              </button>
            </div>
            <p className="helper">
              OMDb data is for noncommercial use under{' '}
              <a
                href="https://creativecommons.org/licenses/by-nc/4.0/"
                target="_blank"
                rel="noopener noreferrer"
              >
                CC BY-NC 4.0
              </a>
              . Coverage and freshness vary. This is not a direct IMDb, Rotten Tomatoes, or
              Metacritic integration.
            </p>
          </details>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          {result && result.imdbId === imdbId && (
            <div role="status">
              {result.ratings.length ? (
                <ul className="ratings-list">
                  {result.ratings.map((rating) => (
                    <li key={rating.source}>
                      <strong>{rating.source}</strong>
                      <span>
                        {rating.value}
                        {rating.source === 'Rotten Tomatoes' ? '%' : ` / ${rating.scale}`}
                      </span>
                      {rating.votes !== undefined && (
                        <small>{rating.votes.toLocaleString()} votes</small>
                      )}
                      <small>via OMDb</small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="helper">
                  OMDb has no supported scores for this title. Missing scores are not zero.
                </p>
              )}
              <p className="helper">
                Retrieved {new Date(result.fetchedAt).toLocaleString()}. This is the fetch time, not
                the age of the source’s rating.{' '}
                <a href="https://www.omdbapi.com/" target="_blank" rel="noopener noreferrer">
                  Data supplied by OMDb
                </a>
                .
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}

import { useRef, useState } from 'react';
import { progressVersion } from '../core/progress-edit';
import { getEpisodeSchedule } from '../catalog';
import {
  emptyTracking,
  episodeLabel,
  sessionEpisodes,
  trackingSummary,
} from '../core/episode-tracking';
import type { EpisodeAction, TrackedEpisode } from '../core/episode-types';
import type { LibraryState, Media } from '../core/types';
import type { createLibraryStore } from '../core/store';
import './episodes.css';

type Store = ReturnType<typeof createLibraryStore>;
export function episodeSource(state: LibraryState, mediaId: string): string | undefined {
  const media = state.media[mediaId];
  if (media?.provider === 'tvmaze') return media.id;
  return Object.entries(state.aliases).find(
    ([key, target]) => target === mediaId && /^tvmaze:\d+$/.test(key),
  )?.[0];
}
export function EpisodePanel({
  state,
  media,
  store,
}: {
  state: LibraryState;
  media: Media;
  store: Store;
}) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [spoilers, setSpoilers] = useState(false);
  const [season, setSeason] = useState('1');
  const [number, setNumber] = useState('1');
  const [reconcile, setReconcile] = useState(false);
  const [name, setName] = useState('');
  const [limit, setLimit] = useState(50);
  const tracking = state.episodeTracking?.[media.id] ?? emptyTracking('1970-01-01T00:00:00.000Z');
  const session = tracking.sessions.find((s) => s.id === tracking.activeSessionId)!;
  const episodes = sessionEpisodes(tracking, session);
  const sourceId = episodeSource(state, media.id);
  const run = async (work: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The episode change was not saved.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const apply = (action: EpisodeAction) =>
    run(() =>
      store.dispatch({ type: 'episodeTracking', action, expectedRevision: state.revision }),
    );
  const mark = (episode: TrackedEpisode, status: 'watched' | 'skipped' | 'unmarked') =>
    apply({ type: 'mark', mediaId: media.id, sessionId: session.id, episode, status });
  const watched = Object.values(session.marks).filter((m) => m.status === 'watched').length;
  const skipped = Object.values(session.marks).filter((m) => m.status === 'skipped').length;
  return (
    <section className="episode-panel" aria-label="Episode checklist and rewatches">
      <h3>Episode checklist &amp; rewatches</h3>
      <p className="muted">
        This checklist is separate from your existing progress count and bookmark. Earlier counts
        are kept exactly as entered; no episodes have been guessed as watched. The +1 progress
        button still changes only that manual count.
      </p>
      {!state.media[media.id] ? (
        <p>Save this title to your library before tracking episodes.</p>
      ) : (
        <>
          <fieldset aria-busy={busy}>
            <label>
              Viewing session
              <select
                aria-disabled={busy}
                value={session.id}
                onChange={(e) =>
                  void apply({
                    type: 'selectSession',
                    mediaId: media.id,
                    sessionId: e.target.value,
                  })
                }
              >
                {tracking.sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.finishedAt ? ' (finished)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <p role="status">
              {watched} checked watched · {skipped} skipped ·{' '}
              {trackingSummary(tracking, session, media)}
            </p>
            {session.id === 'original' && (
              <div>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setReconcile(!reconcile)}
                >
                  Use checked episodes as progress count…
                </button>
                {reconcile && (
                  <div className="episode-reconcile">
                    <p>
                      This replaces the manual finished count (
                      {state.progress[media.id]?.episodesWatched ?? 0}) with {watched} checked
                      watched episodes (including specials, excluding skipped). Status becomes{' '}
                      {watched ? 'Watching' : 'Plan to watch'}. Earlier history and your bookmark
                      are kept. This does not guess any episode marks.
                    </p>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => setReconcile(false)}
                    >
                      Keep manual count
                    </button>
                    <button
                      type="button"
                      className="button primary"
                      onClick={() =>
                        void run(async () => {
                          await store.saveProgress(
                            media,
                            { episodesWatched: watched, status: watched ? 'watching' : 'planned' },
                            progressVersion(state, media).token,
                          );
                          setReconcile(false);
                        })
                      }
                    >
                      Replace count with {watched}
                    </button>
                  </div>
                )}
              </div>
            )}
            <div className="episode-controls">
              {sourceId && media.kind !== 'movie' && (
                <button
                  type="button"
                  className="button secondary"
                  aria-disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const episodes = await getEpisodeSchedule(sourceId);
                      await store.dispatch({
                        type: 'episodeTracking',
                        action: { type: 'cache', mediaId: media.id, sourceId, episodes },
                        expectedRevision: state.revision,
                      });
                    })
                  }
                >
                  {busy ? 'Working…' : 'Refresh episode list'}
                </button>
              )}
              <button
                type="button"
                className="button secondary"
                aria-disabled={busy}
                onClick={() =>
                  void apply({
                    type: 'finishSession',
                    mediaId: media.id,
                    sessionId: session.id,
                    finished: !session.finishedAt,
                  })
                }
              >
                {session.finishedAt ? 'Reopen viewing' : 'Mark viewing finished'}
              </button>
              <label className="episode-checkbox">
                <input
                  type="checkbox"
                  checked={spoilers}
                  onChange={(e) => setSpoilers(e.target.checked)}
                />
                Show episode titles (spoilers)
              </label>
            </div>
            <p className="muted">
              {tracking.checkedAt
                ? `Episode list checked ${new Date(tracking.checkedAt).toLocaleString()}.`
                : 'Episode schedule has not been checked.'}{' '}
              {sourceId
                ? 'TVmaze dates may change and do not confirm availability on your watch site. Date-only episodes are treated as aired only after their UTC calendar day has passed.'
                : 'Automatic episode data is unavailable for this source. Add manual episodes below.'}
            </p>
            {episodes.length > 0 && (
              <ul className="episode-list">
                {episodes.slice(0, limit).map((episode) => (
                  <li key={episode.id}>
                    <span>
                      {episodeLabel(episode, spoilers)}
                      {!tracking.episodes.some((e) => e.id === episode.id) && (
                        <small> · saved manual or previously listed episode</small>
                      )}
                    </span>
                    <select
                      aria-disabled={busy}
                      aria-label={`Status for ${episodeLabel(episode)}`}
                      value={session.marks[episode.id]?.status ?? 'unmarked'}
                      onChange={(e) =>
                        void mark(episode, e.target.value as 'watched' | 'skipped' | 'unmarked')
                      }
                    >
                      <option value="unmarked">Not marked</option>
                      <option value="watched">Watched</option>
                      <option value="skipped">Skipped</option>
                    </select>
                  </li>
                ))}
              </ul>
            )}
            {episodes.length > limit && (
              <button
                type="button"
                className="button secondary"
                onClick={() => setLimit((n) => n + 50)}
              >
                Show 50 more episodes
              </button>
            )}
            <details>
              <summary>Add a manual episode</summary>
              <p className="muted">
                Use when the provider has no episode data. Manual entries are not automatically
                matched to later provider entries.
              </p>
              <div className="episode-controls">
                <label>
                  Season
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    value={season}
                    onChange={(e) => setSeason(e.target.value)}
                  />
                </label>
                <label>
                  Episode
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={number}
                    onChange={(e) => setNumber(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    const s = Number(season),
                      n = Number(number);
                    if (
                      !season ||
                      !number ||
                      !Number.isSafeInteger(s) ||
                      !Number.isSafeInteger(n) ||
                      s < 0 ||
                      n < 0 ||
                      s > 10000 ||
                      n > 100000
                    ) {
                      setError('Enter valid whole season and episode numbers.');
                      return;
                    }
                    void mark(
                      {
                        id: `manual:${s}:${n}`,
                        season: s,
                        number: n,
                        title: '',
                        special: s === 0 || n === 0,
                      },
                      'watched',
                    );
                  }}
                >
                  Mark manual episode watched
                </button>
              </div>
            </details>
            <details>
              <summary>Start a separate rewatch</summary>
              <p className="muted">
                Creates an empty viewing session. Your original progress, completion, history and
                episode marks stay unchanged.
              </p>
              <label>
                Rewatch name (optional)
                <input
                  value={name}
                  maxLength={100}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Weekend rewatch"
                />
              </label>
              <button
                type="button"
                className="button secondary"
                aria-disabled={busy}
                onClick={() => void apply({ type: 'startRewatch', mediaId: media.id, name })}
              >
                Start rewatch
              </button>
            </details>
            {session.id !== 'original' && (
              <div className="episode-controls">
                <p>Manual rewatch count: {session.manualCount}. Separate from checked episodes.</p>
                <button
                  type="button"
                  className="button secondary"
                  aria-disabled={busy || session.manualCount >= 100000}
                  onClick={() => {
                    if (session.manualCount >= 100000) return;
                    void apply({
                      type: 'sessionCount',
                      mediaId: media.id,
                      sessionId: session.id,
                      count: session.manualCount + 1,
                    });
                  }}
                >
                  +1 rewatch {media.kind === 'movie' ? 'viewing' : 'episode'}
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={!session.manualCount}
                  onClick={() =>
                    void apply({
                      type: 'sessionCount',
                      mediaId: media.id,
                      sessionId: session.id,
                      count: Math.max(0, session.manualCount - 1),
                    })
                  }
                >
                  Undo one count
                </button>
              </div>
            )}
          </fieldset>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}

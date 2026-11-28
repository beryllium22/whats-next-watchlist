import { useRef, useState } from 'react';
import { getEpisodeSchedule } from '../catalog';
import { episodeInboxPreview, episodeLabel } from '../core/episode-tracking';
import type { LibraryState } from '../core/types';
import type { createLibraryStore } from '../core/store';
import { episodeSource } from './EpisodePanel';
import './episodes.css';

export function EpisodeInbox({
  state,
  store,
  onOpen,
}: {
  state: LibraryState;
  store: ReturnType<typeof createLibraryStore>;
  onOpen?: (id: string) => void;
}) {
  const [error, setError] = useState('');
  const [working, setWorking] = useState('');
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const lock = useRef(false);
  const section = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(state.settings.episodeInboxEnabled === true);
  const [limit, setLimit] = useState(20);
  const enabled = state.settings.episodeInboxEnabled === true;
  const now = Date.now();
  const shows = Object.values(state.media).filter(
    (m) => m.kind !== 'movie' && episodeSource(state, m.id),
  );
  const run = async (id: string, task: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    const previousFocus = document.activeElement as HTMLElement | null;
    const focusWasInside = !!previousFocus && !!section.current?.contains(previousFocus);
    setWorking(id);
    setError('');
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The inbox could not be updated.');
    } finally {
      lock.current = false;
      setWorking('');
      requestAnimationFrame(() => {
        if (
          focusWasInside &&
          previousFocus &&
          !previousFocus.isConnected &&
          document.activeElement === document.body
        ) {
          const target = [
            ...(section.current?.querySelectorAll<HTMLButtonElement>('[data-episode-refresh]') ??
              []),
          ].find((button) => button.dataset.episodeRefresh === id);
          target?.focus({ preventScroll: true });
        }
      });
    }
  };
  return (
    <section ref={section} className="episode-inbox" aria-label="New episode inbox">
      <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary>New episodes for your shows</summary>
        <label className="episode-checkbox">
          <input
            type="checkbox"
            checked={pendingEnabled ?? enabled}
            aria-disabled={!!working}
            onClick={(event) => {
              if (lock.current) event.preventDefault();
            }}
            onChange={(event) => {
              if (lock.current) return;
              const nextEnabled = event.currentTarget.checked;
              // Keep the native control responsive while the durable write is pending.
              // Content below uses the committed preference, and failures restore it.
              setPendingEnabled(nextEnabled);
              void run('setting', () =>
                store.dispatch({
                  type: 'updateSettings',
                  patch: { episodeInboxEnabled: nextEnabled },
                }),
              ).finally(() => setPendingEnabled(null));
            }}
          />
          Show my episode inbox
        </label>
        {pendingEnabled !== null && <p role="status">Saving inbox preference…</p>}
        <p className="muted">
          Optional, in-app reminders from saved TVmaze episode lists. Refresh a show to check its
          schedule. No background checks or notifications while the app is closed. Air dates can
          change and are not streaming availability. Date-only episodes use a conservative UTC-day
          boundary; exact times are shown in your local time zone.
        </p>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {enabled && (
          <>
            {!shows.length && <p>Save a TVmaze series to check its upcoming episodes here.</p>}
            <ul>
              {shows.slice(0, limit).map((media) => {
                const tracking = state.episodeTracking?.[media.id];
                const snoozed = tracking?.snoozedUntil && Date.parse(tracking.snoozedUntil) > now;
                const preview = episodeInboxPreview(snoozed ? undefined : tracking, now);
                return (
                  <li key={media.id}>
                    <strong>{media.title}</strong>
                    <p className="muted">
                      {tracking?.checkedAt
                        ? `Last checked ${new Date(tracking.checkedAt).toLocaleString()}${now - Date.parse(tracking.checkedAt) > 86400000 ? ' · refresh recommended' : ''}`
                        : 'Not checked yet'}
                    </p>
                    {snoozed ? (
                      <p>Snoozed until {new Date(tracking!.snoozedUntil!).toLocaleString()}.</p>
                    ) : (
                      <>
                        {[
                          { label: 'Up next', episodes: preview.upcoming },
                          { label: 'Recent episodes', episodes: preview.recent },
                        ].map(({ label, episodes }) =>
                          episodes.length ? (
                            <div key={label}>
                              <p>
                                <strong>{label}</strong>
                              </p>
                              {episodes.map((e) => (
                                <div key={e.id} className="episode-controls">
                                  <span>
                                    {episodeLabel(e)} ·{' '}
                                    {e.airstamp
                                      ? new Date(e.airstamp).toLocaleString()
                                      : (e.airdate ?? 'Date to be announced')}
                                    {!e.airstamp && e.airdate ? ' (air time unknown)' : ''}
                                  </span>
                                  <button
                                    type="button"
                                    className="button secondary"
                                    aria-disabled={!!working}
                                    onClick={() =>
                                      void run(media.id, () =>
                                        store.dispatch({
                                          type: 'episodeTracking',
                                          action: {
                                            type: 'dismissEpisode',
                                            mediaId: media.id,
                                            episodeId: e.id,
                                          },
                                          expectedRevision: state.revision,
                                        }),
                                      )
                                    }
                                  >
                                    Dismiss {episodeLabel(e)}
                                  </button>
                                </div>
                              ))}
                            </div>
                          ) : null,
                        )}
                        {tracking?.checkedAt && !preview.upcoming.length && !preview.recent.length && (
                          <p>No undismissed upcoming or recent episodes in this cached list.</p>
                        )}
                        {preview.unannounced > 0 && (
                          <p>
                            {preview.unannounced} episode{preview.unannounced === 1 ? '' : 's'} with no announced date.
                          </p>
                        )}
                        {preview.hasMore && (
                          <p>More episodes are available in the title checklist.</p>
                        )}
                      </>
                    )}
                    <div className="episode-controls">
                      <button
                        type="button"
                        data-episode-refresh={media.id}
                        className="button secondary"
                        aria-disabled={!!working}
                        onClick={() =>
                          void run(media.id, async () => {
                            const sourceId = episodeSource(state, media.id)!;
                            const episodes = await getEpisodeSchedule(sourceId);
                            await store.dispatch({
                              type: 'episodeTracking',
                              action: { type: 'cache', mediaId: media.id, sourceId, episodes },
                              expectedRevision: state.revision,
                            });
                          })
                        }
                      >
                        {working === media.id ? 'Working…' : `Refresh ${media.title}`}
                      </button>
                      {tracking && (
                        <button
                          type="button"
                          className="button secondary"
                          aria-disabled={!!working}
                          onClick={() =>
                            void run(media.id, () =>
                              store.dispatch({
                                type: 'episodeTracking',
                                action: {
                                  type: 'snooze',
                                  mediaId: media.id,
                                  until: snoozed
                                    ? null
                                    : new Date(now + 7 * 86400000).toISOString(),
                                },
                                expectedRevision: state.revision,
                              }),
                            )
                          }
                        >
                          {snoozed ? 'End snooze' : 'Snooze 7 days'}
                        </button>
                      )}
                      {!!tracking?.dismissed.length && (
                        <button
                          type="button"
                          className="button secondary"
                          aria-disabled={!!working}
                          onClick={() =>
                            void run(media.id, () =>
                              store.dispatch({
                                type: 'episodeTracking',
                                action: { type: 'restoreDismissed', mediaId: media.id },
                                expectedRevision: state.revision,
                              }),
                            )
                          }
                        >
                          Show dismissed episodes again
                        </button>
                      )}
                      {onOpen && (
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() => onOpen(media.id)}
                        >
                          Open checklist
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {shows.length > limit && (
              <button
                type="button"
                className="button secondary"
                onClick={() => setLimit((n) => n + 20)}
              >
                Show 20 more shows
              </button>
            )}
          </>
        )}
      </details>
    </section>
  );
}

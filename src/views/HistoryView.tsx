import { Check, ChevronRight, History, Play, Plus } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { filterHistory } from '../core/history-search';
import type { HistoryFilter } from '../core/history-search';
import { groupHistory, historyDayLabel } from '../core/history-presentation';
import type { HistoryEvent, Media, LibraryState } from '../core/types';
import { resolveMediaId } from '../core/model';
import { STATUS_LABELS } from '../components/MediaCard';
import type { View } from '../app-types';
import type { Dispatch, SetStateAction } from 'react';
import { EmptyState } from '../components/EmptyState';

interface HistoryViewProps {
  state: LibraryState;
  historyCount: number;
  setHistoryCount: Dispatch<SetStateAction<number>>;
  navigate: (next: View, listId?: string) => void;
  openMedia: (media: Media) => void;
}
export function HistoryView({
  state,
  historyCount,
  setHistoryCount,
  navigate,
  openMedia,
}: HistoryViewProps) {
  const filterId = useId();
  const [query, setQuery] = useState('');
  const [type, setType] = useState<HistoryFilter>('all');
  const filtered = useMemo(() => filterHistory(state, query, type), [state, query, type]);
  const days = groupHistory(filtered.slice(0, historyCount));
  const resetFilters = () => { setQuery(''); setType('all'); setHistoryCount(40); };
  const titleOf = (event: HistoryEvent) => {
    const id = resolveMediaId(state, event.mediaId);
    return id ? (state.media[id]?.title ?? 'Saved title') : 'Saved title';
  };
  const renderEvent = (event: HistoryEvent) => {
    const id = resolveMediaId(state, event.mediaId);
    const media = id ? state.media[id] : undefined;
    const Row = media ? 'button' : 'div';
    return (
      <Row
        className="history-row"
        key={event.id}
        onClick={media ? () => openMedia(media) : undefined}
      >
        <span className={`history-icon ${event.type === 'completed' ? 'complete' : ''}`}>
          {event.type === 'completed' ? (
            <Check size={18} />
          ) : event.type === 'added' ? (
            <Plus size={18} />
          ) : (
            <Play size={16} />
          )}
        </span>
        <span className="history-copy">
          <strong>{titleOf(event)}</strong>
          <small>
            {event.type === 'added'
              ? 'Added to your library'
              : event.type === 'completed'
                ? 'Marked complete'
                : `${STATUS_LABELS[event.progress.status]}${media && media.kind !== 'movie' ? ` · S${event.progress.season} · E${event.progress.episode} · ${event.progress.episodesWatched} episodes logged` : ''}`}
            {event.progress.positionMinutes > 0
              ? ` · paused at ${event.progress.positionMinutes} min`
              : ''}
          </small>
        </span>
        <time dateTime={event.timestamp} title={new Date(event.timestamp).toLocaleString()}>
          {new Date(event.timestamp).toLocaleTimeString(undefined, {
            hour: 'numeric',
            minute: '2-digit',
          })}
        </time>
        {media && <ChevronRight size={16} />}
      </Row>
    );
  };
  return (
    <>
      <div className="page-title">
        <div>
          <h1>Watch history</h1>
          <p>A record of your progress, even when your playlists change.</p>
        </div>
        <span className="count-pill">{state.history.length} {state.history.length === 1 ? 'entry' : 'entries'}</span>
      </div>
      {!state.history.length ? (
        <EmptyState
          icon={History}
          title="No watch history yet"
          description="Save a title or update your progress to add your first entry."
          action={() => navigate('discover')}
          label="Browse catalog"
        />
      ) : (
        <>
        <div className="form-grid" role="search" aria-label="Search watch history">
          <label>Search history by title<input type="search" value={query} maxLength={200} placeholder="Find a title in your history" onChange={event => { setQuery(event.target.value); setHistoryCount(40); }} /></label>
          <label><span id={filterId}>Entry type</span><select aria-labelledby={filterId} value={type} onChange={event => { setType(event.target.value as HistoryFilter); setHistoryCount(40); }}>
            <option value="all">All entries</option><option value="added">Added titles</option><option value="progress">Progress updates</option><option value="completed">Completions</option><option value="status">Status changes</option>
          </select></label>
        </div>
        <p className="helper" role="status">{filtered.length} matching {filtered.length === 1 ? 'entry' : 'entries'}{query.trim() || type !== 'all' ? ` out of ${state.history.length}` : ''}.</p>
        {(query || type !== 'all') && <button className="button secondary small" onClick={resetFilters}>Clear history filters</button>}
        {!filtered.length && <p className="muted">No matching history. Try another title or clear the filters.</p>}
        <div className="history-list">
          {days.map((day) => (
            <section className="history-day" key={day.groups[0][0].id}>
              <h2>{historyDayLabel(day.timestamp)}</h2>
              {day.groups.map((events) =>
                events.length > 1 ? (
                  <details className="history-added-group" key={events[0].id}>
                    <summary>
                      <strong>Added {events.length} titles</strong>
                      <span>{events.map(titleOf).join(', ')}</span>
                    </summary>
                    {events.map(renderEvent)}
                  </details>
                ) : (
                  renderEvent(events[0])
                ),
              )}
            </section>
          ))}
          {filtered.length > historyCount && (
            <div className="load-more">
              <button className="button secondary" onClick={() => setHistoryCount((n) => n + 40)}>
                Earlier entries
              </button>
            </div>
          )}
        </div>
        </>
      )}
    </>
  );
}

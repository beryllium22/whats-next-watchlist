import { useState, useRef, useEffect } from 'react';
import type { LibraryState, Media, WatchStatus } from '../core/types';
import type {
  PickPreferences,
  SavedSmartFilter,
  SmartFilterCriteria,
  OrganizationAction,
  OrganizationUndo,
} from '../core/organization';
import {
  defaultSmartCriteria,
  pickCandidates,
  pickerGenres,
  validateSmartCriteria,
} from '../core/organization';
import { STATUS_LABELS } from './MediaCard';
import { Dialog } from './Dialog';
import { MutationDialog } from './MutationDialog';
import { messageOf } from '../core/errors';
import { selectedCategories } from '../core/catalog-genres';
import { CategoryPicker } from './CategoryPicker';
import './organization.css';

const kindOptions = (
  <>
    <option value="all">All types</option>
    <option value="movie">Movies</option>
    <option value="tv">Series</option>
    <option value="anime">Anime</option>
    <option value="custom">Custom</option>
  </>
);
const numericKeys = ['maxRuntimeMinutes', 'minYear', 'maxYear', 'minUserRating'] as const;
const numericDrafts = (c: SmartFilterCriteria) =>
  Object.fromEntries(
    numericKeys.map((key) => [key, c[key] === null ? '' : String(c[key])]),
  ) as Record<(typeof numericKeys)[number], string>;
function criteriaFromDrafts(
  criteria: SmartFilterCriteria,
  drafts: ReturnType<typeof numericDrafts>,
) {
  const numeric: Partial<SmartFilterCriteria> = {};
  for (const key of numericKeys) {
    const raw = drafts[key].trim();
    if (raw && !/^\d+(?:\.\d+)?$/.test(raw))
      throw new Error('Enter valid numbers or leave number filters blank.');
    numeric[key] = raw === '' ? null : Number(raw);
  }
  return validateSmartCriteria({ ...criteria, ...numeric });
}
export function SmartFilters({
  state,
  criteria,
  onChange,
  onSave,
  onDelete,
}: {
  state: LibraryState;
  criteria: SmartFilterCriteria;
  onChange: (c: SmartFilterCriteria) => void;
  onSave: (filter: SavedSmartFilter) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [selected, setSelected] = useState('');
  const [naming, setNaming] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const saveFilterRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const savedViewRef = useRef<HTMLSelectElement>(null);
  const [drafts, setDrafts] = useState(() => numericDrafts(criteria));
  useEffect(() => {
    if (naming && !selected) nameRef.current?.focus({ preventScroll: true });
  }, [naming, selected]);
  useEffect(() => {
    if (!restoreFocus.current || busy) return;
    restoreFocus.current = false;
    (savedViewRef.current ?? saveFilterRef.current)?.focus({ preventScroll: true });
  }, [selected, naming, busy, state.savedFilters]);
  useEffect(
    () => setDrafts(numericDrafts(criteria)),
    [criteria.maxRuntimeMinutes, criteria.minYear, criteria.maxYear, criteria.minUserRating],
  );
  let numberError = '';
  try {
    criteriaFromDrafts(criteria, drafts);
  } catch (e) {
    numberError = messageOf(e);
  }
  const genres = pickerGenres(Object.values(state.media), criteria.kind);
  const update = (patch: Partial<SmartFilterCriteria>) => {
    setError('');
    onChange({ ...criteria, ...patch });
  };
  const run = async (action: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return (
    <details className="smart-filters">
      <summary>More filters</summary>
      <div className="organization-fields">
        <label>
          Title type
          <select
            aria-label="Title type"
            value={criteria.kind}
            onChange={(e) => update({ kind: e.target.value as SmartFilterCriteria['kind'], genre: '', categories: [] })}
          >
            {kindOptions}
          </select>
        </label>
        <CategoryPicker
          label="Library categories"
          options={genres}
          selected={selectedCategories(criteria)}
          match={criteria.categoryMatch ?? 'any'}
          onChange={(categories) => update({ genre: '', categories })}
          onMatchChange={(categoryMatch) => update({ categoryMatch })}
        />
        {(
          [
            { key: 'maxRuntimeMinutes', label: 'Maximum minutes', min: 1, max: 10000 },
            { key: 'minYear', label: 'From year', min: 1800, max: 3000 },
            { key: 'maxYear', label: 'Through year', min: 1800, max: 3000 },
            { key: 'minUserRating', label: 'My minimum rating', min: 0, max: 10 },
          ] as const
        ).map(({ key, label, min, max }) => (
          <label key={key}>
            {label}
            <input
              type="number"
              min={min}
              max={max}
              step={key === 'minUserRating' ? '0.5' : '1'}
              value={drafts[key]}
              aria-invalid={!!numberError}
              aria-describedby={numberError ? 'smart-number-error' : undefined}
              onChange={(e) => setDrafts({ ...drafts, [key]: e.target.value })}
              onBlur={() => {
                if (!numberError) update(criteriaFromDrafts(criteria, drafts));
              }}
            />
          </label>
        ))}
      </div>
      {numberError && (
        <p id="smart-number-error" role="alert" className="error-text">
          {numberError} Previous valid filters stay applied.
        </p>
      )}
      <p className="helper">
        Runtime is an estimate for one episode or movie. Titles with unknown values are excluded
        only when you filter that value.
      </p>
      <fieldset aria-busy={busy} className="organization-save">
        {!!state.savedFilters?.length && (
          <label>
            Saved filter
            <select
              aria-label="Saved filter"
              ref={savedViewRef}
              value={selected}
              aria-disabled={busy}
              onChange={(e) => {
                if (working.current) return;
                const f = state.savedFilters?.find((f) => f.id === e.target.value);
                setSelected(f?.id ?? '');
                setName(f?.name ?? '');
                setNaming(false);
                if (f) {
                  onChange({ ...f.criteria });
                  setDrafts(numericDrafts(f.criteria));
                }
                setError('');
              }}
            >
              <option value="">Current filters</option>
              {(state.savedFilters ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {(selected || naming) && (
          <>
            <label>
              Filter name
              <input
                ref={nameRef}
                value={name}
                maxLength={80}
                readOnly={busy}
                onChange={(e) => setName(e.target.value)}
                placeholder="Weekend movies"
              />
            </label>
            <p className="helper">
              Saved filters apply within the library or watchlist you are viewing.
            </p>
            <div className="inline-actions">
              <button
                className="button secondary small"
                aria-disabled={busy || !!numberError}
                onClick={() => {
                  if (numberError) return;
                  void run(async () => {
                    const c = criteriaFromDrafts(criteria, drafts);
                    onChange(c);
                    const id = selected || `filter:${crypto.randomUUID()}`;
                    await onSave({ id, name, criteria: c });
                    setSelected(id);
                    setName(name.trim());
                  });
                }}
              >
                {busy ? 'Saving…' : selected ? 'Update saved filter' : 'Save filter'}
              </button>
              {selected ? (
                <button
                  className="text-button"
                  aria-disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await onDelete(selected);
                      restoreFocus.current = true;
                      setSelected('');
                      setName('');
                      setNaming(false);
                    })
                  }
                >
                  Delete saved filter
                </button>
              ) : (
                <button
                  className="text-button"
                  aria-disabled={busy}
                  onClick={() => {
                    if (working.current) return;
                    restoreFocus.current = true;
                    setNaming(false);
                    setName('');
                    setError('');
                  }}
                >
                  Cancel saving filter
                </button>
              )}
            </div>
          </>
        )}
        <div className="inline-actions">
          {!selected && !naming && (
            <button
              ref={saveFilterRef}
              className="button secondary small"
              onClick={() => setNaming(true)}
            >
              Save this filter…
            </button>
          )}
          <button
            className="text-button"
            aria-disabled={busy}
            onClick={() => {
              if (working.current) return;
              setSelected('');
              setName('');
              setNaming(false);
              setError('');
              setDrafts(numericDrafts(defaultSmartCriteria()));
              onChange(defaultSmartCriteria());
            }}
          >
            Clear all filters
          </button>
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </details>
  );
}
export function SmartPickDialog({
  state,
  catalogItems = [],
  watchlistItems,
  watchlistName,
  initialSource,
  lastId,
  onPicked,
  onShown,
  onBrowse,
  onClose,
}: {
  state: LibraryState;
  catalogItems?: Media[];
  watchlistItems?: Media[];
  watchlistName?: string;
  initialSource?: 'library' | 'watchlist' | 'catalog';
  lastId?: string;
  onPicked: (media: Media) => void;
  onShown?: (media: Media) => void;
  onBrowse?: () => void;
  onClose: () => void;
}) {
  const defaults = (): PickPreferences => ({
    kind: 'all',
    genre: '',
    categories: [],
    categoryMatch: 'any',
    maxMinutes: null,
    includeOnHold: false,
  });
  const initial = initialSource ?? (Object.keys(state.media).length ? 'library' : 'catalog');
  const sourceItems = (value: 'library' | 'watchlist' | 'catalog') =>
    value === 'catalog'
      ? catalogItems
      : value === 'watchlist'
        ? (watchlistItems ?? [])
        : Object.values(state.media);
  const [source, setSource] = useState(initial);
  const [prefs, setPrefs] = useState<PickPreferences>(defaults);
  const [minutes, setMinutes] = useState('');
  const [pick, setPick] = useState<Media | undefined>(() => {
    const available = pickCandidates(sourceItems(initial), state, defaults(), lastId);
    return available[Math.floor(Math.random() * available.length)];
  });
  const [previous, setPrevious] = useState(pick?.id ?? lastId);
  const [preferencesOpen, setPreferencesOpen] = useState(!pick);
  const notified = useRef<Media | undefined>(undefined);
  useEffect(() => {
    if (pick && notified.current !== pick) {
      notified.current = pick;
      onShown?.(pick);
    }
  }, [pick, onShown]);
  const pickButton = useRef<HTMLButtonElement>(null);
  const items =
    source === 'catalog'
      ? catalogItems
      : source === 'watchlist'
        ? (watchlistItems ?? [])
        : Object.values(state.media);
  const genres = pickerGenres(items, prefs.kind);
  const valid =
    minutes.trim() === '' ||
    (/^\d+$/.test(minutes.trim()) && Number(minutes) >= 1 && Number(minutes) <= 10000);
  const choices = valid ? pickCandidates(items, state, prefs, previous) : [];
  const eligibleWithoutFilters = pickCandidates(items, state, defaults());
  const onHoldChoices = pickCandidates(items, state, { ...defaults(), includeOnHold: true });
  const filtered = prefs.kind !== 'all' || selectedCategories(prefs).length > 0 || minutes !== '' || prefs.includeOnHold;
  const suggest = (nextItems: Media[], nextPrefs: PickPreferences, isValid = true) => {
    const available = isValid ? pickCandidates(nextItems, state, nextPrefs, previous) : [];
    const next = available[Math.floor(Math.random() * available.length)];
    setPick(next);
    if (next) setPrevious(next.id);
  };
  const change = (patch: Partial<PickPreferences>, isValid = valid) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    suggest(items, next, isValid);
  };
  const reset = () => {
    setPrefs(defaults());
    setMinutes('');
    suggest(items, defaults());
    pickButton.current?.focus({ preventScroll: true });
  };
  const changeSource = (next: 'library' | 'watchlist' | 'catalog') => {
    setSource(next);
    setPrefs(defaults());
    setMinutes('');
    suggest(sourceItems(next), defaults());
  };
  return (
    <Dialog
      title="Random pick"
      onClose={onClose}
      footer={
        <>
          <div id="pick-feedback" aria-live="polite" className="pick-result">
            {pick ? (
              <>
                <h3 title={pick.title}>{pick.title}</h3>
                <p>
                  {pick.runtimeMinutes
                    ? `About ${pick.runtimeMinutes} minutes${pick.kind === 'movie' ? '' : ' per episode'}`
                    : 'Runtime unknown'}
                </p>
              </>
            ) : !valid ? (
              <p>Fix or clear the time limit to pick a title.</p>
            ) : !items.length ? (
              <p>
                {source === 'catalog'
                  ? 'No catalog titles are loaded yet. Open Discover to browse.'
                  : source === 'watchlist'
                    ? 'This watchlist is empty. Choose another source or browse titles to add.'
                    : 'No titles are saved yet. Choose the loaded catalog or browse titles to add.'}
              </p>
            ) : !choices.length ? (
              <p>
                {eligibleWithoutFilters.length
                  ? 'No eligible titles match these choices. Reset the choices or try another source.'
                  : onHoldChoices.length
                    ? 'The available titles are on hold. Include on-hold titles or try another source.'
                    : 'All titles in this source are completed or dropped. Try another source or browse more titles.'}
              </p>
            ) : (
              <p>
                {choices.length} {choices.length === 1 ? 'title matches' : 'titles match'}.
              </p>
            )}
          </div>
          <div className="picker-recovery">
            {filtered && (
              <button className="text-button" onClick={reset}>
                Reset choices
              </button>
            )}
            {!choices.length &&
              !prefs.includeOnHold &&
              onHoldChoices.length > eligibleWithoutFilters.length && (
                <button
                  className="text-button"
                  onClick={() => {
                    setPrefs({ ...defaults(), includeOnHold: true });
                    setMinutes('');
                    suggest(items, { ...defaults(), includeOnHold: true });
                    pickButton.current?.focus({ preventScroll: true });
                  }}
                >
                  Try on-hold titles
                </button>
              )}
            {onBrowse && (
              <button className="text-button" onClick={onBrowse}>
                Browse more titles
              </button>
            )}
          </div>
          <div className="dialog-actions">
            <button className="button secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              ref={pickButton}
              className="button secondary"
              aria-disabled={!choices.length || !valid}
              aria-describedby={!choices.length || !valid ? 'pick-feedback' : undefined}
              onClick={() => {
                if (!valid || !choices.length) return;
                const next = choices[Math.floor(Math.random() * choices.length)];
                setPick(next);
                setPrevious(next.id);
              }}
            >
              {pick ? 'Another pick' : 'Pick a title'}
            </button>
            {pick && (
              <button className="button primary" onClick={() => onPicked(pick)}>
                View title
              </button>
            )}
          </div>
        </>
      }
    >
      <p className="helper">
        {source === 'catalog'
          ? 'Picking from loaded Discover titles, not the entire catalog.'
          : source === 'watchlist'
            ? `Picking from ${watchlistName || 'this watchlist'}.`
            : 'Picking from your saved titles.'}
      </p>
      <details
        className="smart-filters"
        open={preferencesOpen}
        onToggle={(e) => setPreferencesOpen(e.currentTarget.open)}
      >
        <summary>Change preferences</summary>
        <div className="organization-fields">
          <label>
            Pick from
            <select
              aria-label="Pick from"
              value={source}
              onChange={(e) => changeSource(e.target.value as typeof source)}
            >
              <option value="library">All saved titles ({Object.keys(state.media).length})</option>
              {watchlistItems && (
                <option value="watchlist">
                  {watchlistName || 'Current watchlist'} ({watchlistItems.length})
                </option>
              )}
              <option value="catalog">Loaded catalog titles ({catalogItems.length})</option>
            </select>
          </label>
          <label>
            Pick title type
            <select
              aria-label="Pick title type"
              value={prefs.kind}
              onChange={(e) =>
                change({ kind: e.target.value as PickPreferences['kind'], genre: '', categories: [] })
              }
            >
              {kindOptions}
            </select>
          </label>
          <CategoryPicker
            label="Pick categories"
            options={genres}
            selected={selectedCategories(prefs)}
            match={prefs.categoryMatch ?? 'any'}
            onChange={(categories) => change({ genre: '', categories })}
            onMatchChange={(categoryMatch) => change({ categoryMatch })}
          />
          <label>
            Time available in minutes
            <input
              type="number"
              min="1"
              max="10000"
              step="1"
              value={minutes}
              aria-invalid={!valid}
              aria-describedby={!valid ? 'pick-time-error' : undefined}
              onChange={(e) => {
                setMinutes(e.target.value);
                const raw = e.target.value.trim();
                const nextValid =
                  raw === '' || (/^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 10000);
                change({ maxMinutes: raw === '' ? null : Number(raw) }, nextValid);
              }}
            />
          </label>
        </div>
        <p className="helper">
          {source === 'catalog'
            ? 'Loaded Discover titles, not the entire catalog. Browse more to expand this source.'
            : source === 'watchlist'
              ? 'Every title in this watchlist is included.'
              : 'Your whole saved library is included.'}{' '}
          Categories reflect the source and title type.
        </p>
        <label className="toggle-row">
          <input
            type="checkbox"
            checked={prefs.includeOnHold}
            onChange={(e) => change({ includeOnHold: e.target.checked })}
          />
          Include on-hold titles
        </label>
        <p className="helper">
          Completed and dropped titles are excluded. Time limits apply per episode or movie and
          exclude unknown runtimes.
        </p>
      </details>
      {!valid && (
        <p id="pick-time-error" className="error-text" role="alert">
          Enter a whole number from 1 to 10,000 minutes, or leave the time blank.
        </p>
      )}
    </Dialog>
  );
}
export function BulkOrganizationDialog({
  mode,
  items,
  state,
  playlistId,
  onApply,
  onDone,
  onClose,
}: {
  mode: 'status' | 'remove';
  items: Media[];
  state: LibraryState;
  playlistId?: string;
  onApply: (action: OrganizationAction) => Promise<void>;
  onDone: () => void;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<WatchStatus>('planned');
  const [revision] = useState(state.revision);
  const memberships = state.playlists.filter((list) =>
    items.some((item) => list.mediaIds.includes(item.id)),
  );
  const [targetId, setTargetId] = useState(playlistId ?? memberships[0]?.id ?? '');
  const playlist = state.playlists.find((p) => p.id === targetId);
  const affectedItems =
    mode === 'remove' ? items.filter((item) => playlist?.mediaIds.includes(item.id)) : items;
  return (
    <MutationDialog
      title={mode === 'status' ? 'Change selected watch statuses' : 'Remove titles from a playlist'}
      confirmLabel={mode === 'status' ? 'Apply status change' : 'Remove from this playlist'}
      disabled={!affectedItems.length || (mode === 'remove' && !playlist)}
      danger={mode === 'remove'}
      onClose={onClose}
      onDone={onDone}
      onCommit={() =>
        onApply(
          mode === 'status'
            ? {
                type: 'bulkStatus',
                mediaIds: affectedItems.map((m) => m.id),
                status,
                expectedRevision: revision,
              }
            : {
                type: 'bulkRemove',
                mediaIds: affectedItems.map((m) => m.id),
                playlistId: targetId,
                expectedRevision: revision,
              },
        )
      }
    >
      {mode === 'remove' && !playlistId && (
        <label>
          Playlist to remove from
          <select
            aria-label="Playlist to remove from"
            value={targetId}
            onChange={(event) => setTargetId(event.target.value)}
          >
            {memberships.map((list) => (
              <option key={list.id} value={list.id}>
                {list.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {mode === 'remove' && !memberships.length && (
        <p role="status">
          These titles are not in any playlist. They stay in your library and watch history.
        </p>
      )}
      <p>
        {items.length} {items.length === 1 ? 'saved title' : 'saved titles'} selected
        {mode === 'remove' && playlist ? ` in “${playlist.name}”` : ''}.
      </p>
      {mode === 'remove' && (
        <p>
          {affectedItems.length}{' '}
          {affectedItems.length === 1 ? 'title will be removed' : 'titles will be removed'} from
          this playlist. Selected titles outside this playlist are unchanged.
        </p>
      )}
      {mode === 'status' ? (
        <>
          <label>
            New watch status
            <select
              aria-label="New watch status"
              value={status}
              onChange={(e) => setStatus(e.target.value as WatchStatus)}
            >
              {Object.entries(STATUS_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <p>
            Changes the status of each selected title across all playlists. Bookmarks and notes stay
            unchanged; a status change is recorded in history. Choosing Completed raises the
            finished count to at least the known episode total, just like completing a single title.
          </p>
        </>
      ) : (
        <p>
          Only membership in this playlist is removed. Titles, progress, other playlists and watch
          history stay in your library.
        </p>
      )}
      <details>
        <summary>Review selected titles</summary>
        <ul className="bulk-preview">
          {items.map((m) => (
            <li key={m.id}>{m.title}</li>
          ))}
        </ul>
      </details>
      <p className="helper">
        You can undo this action until another library change is saved. History and unlocked
        milestones are kept.
      </p>
    </MutationDialog>
  );
}
export function OrganizationUndoBanner({
  receipt,
  onUndo,
  onDismiss,
}: {
  receipt: OrganizationUndo;
  onUndo: () => Promise<void>;
  onDismiss: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const working = useRef(false);
  return (
    <section className="organization-undo" aria-label="Undo organization change">
      <span>{receipt.label}</span>
      <button
        className="button secondary small"
        aria-disabled={busy}
        onClick={async () => {
          if (working.current) return;
          working.current = true;
          setBusy(true);
          try {
            await onUndo();
          } catch (e) {
            setError(messageOf(e));
          } finally {
            working.current = false;
            setBusy(false);
          }
        }}
      >
        {busy ? 'Undoing…' : 'Undo organization change'}
      </button>
      <button className="text-button" onClick={onDismiss} disabled={busy}>
        Dismiss
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

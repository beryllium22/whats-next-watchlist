import type { ReactNode } from 'react';
import { messageOf } from '../core/errors';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, Film, Link2, ListPlus, LoaderCircle, Save, Star } from 'lucide-react';
import type { Episode, Media, WatchProgress } from '../core/types';
import { editableProgressFields, ProgressConflictError, rebaseProgressDraft } from '../core/progress-edit';
import type { ProgressVersion } from '../core/progress-edit';
import { getMediaDetails, safeExternalUrl } from '../catalog';
import { Dialog } from './Dialog';
import { RatingsPanel } from './RatingsPanel';
import { WatchSitesPanel } from './WatchSites';
import { KIND_LABELS, PROVIDER_LABELS, STATUS_LABELS } from './MediaCard';

const numericFields = ['episodesWatched', 'season', 'episode', 'positionMinutes'] as const;
type NumericField = typeof numericFields[number];
const numericDraft = (progress: WatchProgress) => Object.fromEntries(numericFields.map((key) => [key, String(progress[key])])) as Record<NumericField, string>;

function sameEdits(a: WatchProgress, b: WatchProgress) {
  return a.status === b.status && a.episodesWatched === b.episodesWatched &&
    a.season === b.season && a.episode === b.episode && a.positionMinutes === b.positionMinutes &&
    a.notes === b.notes && a.userRating === b.userRating;
}

export function DetailDialog({ media, progress, progressKey, progressToken, token, onSave, onEnrich,
  onLists, onMerge, onClose, episodePanel, episodePanelInitiallyOpen = false,
}: {
  episodePanel?: ReactNode; episodePanelInitiallyOpen?: boolean;
  media: Media; progress: WatchProgress; progressKey?: string; progressToken: string; token: string;
  onSave: (media: Media, patch: Partial<WatchProgress>, expectedToken: string) => Promise<ProgressVersion>;
  onEnrich: (media: Media) => void; onLists: () => void; onMerge?: () => void; onClose: () => void;
}) {
  const [detail, setDetail] = useState(media);
  const [episodesExpanded, setEpisodesExpanded] = useState(episodePanelInitiallyOpen);
  const formId = useId();
  const [failedImage, setFailedImage] = useState<string>();
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [draft, setDraft] = useState(progress);
  const [numbers, setNumbers] = useState(() => numericDraft(progress));
  const form = useRef<HTMLFormElement>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [saved, setSaved] = useState(false);
  const enrich = useRef(onEnrich);
  enrich.current = onEnrich;
  const dirty = useRef(false);
  const saving = useRef(false);
  const baseline = useRef<ProgressVersion>({ progress, token: progressToken });
  const [conflict, setConflict] = useState<ProgressVersion | null>(null);
  const changedFields = () => new Set(editableProgressFields.filter((key) =>
    numericFields.some(field => field === key)
      ? numbers[key as NumericField] !== String(baseline.current.progress[key])
      : draft[key] !== baseline.current.progress[key]));
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  dirty.current = !sameEdits(draft, baseline.current.progress) || numericFields.some((key) => numbers[key] !== String(baseline.current.progress[key]));
  const requestLeave = (action: () => void) => {
    if (saving.current) return;
    if (dirty.current) setLeaving(() => action);
    else action();
  };
  useEffect(() => { if (leaving) keepEditing.current?.focus(); }, [leaving]);
  useEffect(() => {
    // React notifications are advisory; the store checks this same version in its transaction.
    if (saving.current || progressToken === baseline.current.token) return;
    const latest = { progress, token: progressToken };
    if (dirty.current) setConflict(latest);
    else { baseline.current = latest; setDraft(progress); setNumbers(numericDraft(progress)); setConflict(null); setSaved(false); }
  }, [progressToken, progressKey, progress, busy]);
  useEffect(() => {
    if (media.provider === 'custom') return;
    const controller = new AbortController();
    setLoading(true);
    setCatalogError('');
    void getMediaDetails(media, { token, signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setDetail(result.media); setEpisodes(result.episodes); enrich.current(result.media);
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setCatalogError(messageOf(err, 'Details are unavailable right now.'));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [media.id, token]);
  const patch = (value: Partial<WatchProgress>) => {
    if (saving.current) return;
    setNumbers((previous) => {
      const next = { ...previous };
      for (const key of numericFields) if (value[key] !== undefined) next[key] = String(value[key]);
      return next;
    });
    setDraft((previous) => {
      const next: WatchProgress = {
        ...previous, ...value,
        ...(value.status === undefined && previous.status === 'planned' &&
          ((value.episodesWatched ?? 0) > 0 || (value.positionMinutes ?? 0) > 0)
          ? { status: 'watching' as const } : {}),
      };
      return next;
    });
    setSaved(false);
  };
  const patchNumber = (key: NumericField, value: string) => {
    if (saving.current) return;
    setNumbers((previous) => ({ ...previous, [key]: value }));
    if (value.trim() && Number.isFinite(Number(value))) {
      setDraft((previous) => ({ ...previous, [key]: Number(value),
        ...(previous.status === 'planned' && (key === 'episodesWatched' || key === 'positionMinutes') && Number(value) > 0 ? { status: 'watching' as const } : {}),
      }));
    }
    setSaved(false);
  };
  const canMarkComplete = draft.status !== 'completed' || draft.episodesWatched < (detail.totalEpisodes ?? 0);
  const save = (completed = false) => {
    if (conflict || saving.current || (completed && !canMarkComplete) || !form.current?.reportValidity()) return;
    const parsed = { ...draft, ...Object.fromEntries(numericFields.map((key) => [key, Number(numbers[key])])) } as WatchProgress;
    saving.current = true; setError(''); setBusy(true);
    const last = episodes.at(-1);
    // An already-completed record can have newer catalog episodes. Ordinary edits must
    // never turn those into watched episodes without an explicit completion action.
    const finishing = completed || (parsed.status === 'completed' && baseline.current.progress.status !== 'completed');
    const next = finishing ? {
      ...parsed, status: 'completed' as const,
      episodesWatched: Math.max(detail.totalEpisodes ?? 0, parsed.episodesWatched),
      ...(last && parsed.episodesWatched <= (detail.totalEpisodes ?? 0)
        ? { season: last.season, episode: last.number } : {}),
    } : parsed;
    void onSave(detail, next, baseline.current.token)
      .then((committed) => {
        baseline.current = committed;
        setDraft(committed.progress); setNumbers(numericDraft(committed.progress)); dirty.current = false; setConflict(null);
        setSaved(true); setLeaving(null);
      })
      .catch((err) => {
        if (err instanceof ProgressConflictError) setConflict(err.latest);
        else setError(messageOf(err, 'Your progress could not be saved.'));
      })
      .finally(() => { saving.current = false; setBusy(false); });
  };
  const external = safeExternalUrl(detail.provider === 'tvmaze'
    ? `https://www.tvmaze.com/shows/${detail.providerId}`
    : detail.provider === 'tmdb'
      ? `https://www.themoviedb.org/${detail.kind === 'movie' ? 'movie' : 'tv'}/${detail.providerId}`
      : undefined);
  const seasonEpisodes = useMemo(() => episodes.map((ep, index) => ({ ep, index }))
    .filter(({ ep }) => ep.season === draft.season), [episodes, draft.season]);
  return <Dialog title={detail.title} onClose={() => requestLeave(onClose)} wide footer={<>
        {error && <p className="error-text" role="alert">{error}</p>}
        {saved && <p className="success-text" role="status"><Check size={16}/>Progress saved in every playlist.</p>}
        {conflict && <p className="helper" role="status">Saved progress changed. Review the conflict in Your progress before saving.</p>}
        <div className="dialog-actions spread">
          <button className="button secondary" type="button" aria-disabled={busy || !!conflict || !canMarkComplete} onClick={() => save(true)}><Check size={16}/>Mark complete</button>
          <button className="button primary" type="submit" form={formId} aria-disabled={busy || !!conflict}><Save size={16}/>{busy ? 'Saving…' : 'Save progress'}</button>
        </div>
    </>}>
    {leaving && <div className="inline-alert" role="alert">
      <strong>You have unsaved progress.</strong>
      <p>Keep editing to save your changes, or discard them to continue.</p>
      <div className="inline-actions">
        <button ref={keepEditing} type="button" className="button primary" onClick={() => setLeaving(null)}>Keep editing</button>
        <button type="button" className="button secondary" onClick={() => { const proceed = leaving; dirty.current = false; setLeaving(null); proceed(); }}>Discard changes</button>
      </div>
    </div>}
    <div className="detail-overview">
      <div className="detail-poster">
        {detail.imageUrl && failedImage !== detail.imageUrl ? <img src={detail.imageUrl} alt={`${detail.title} cover`} onError={() => setFailedImage(detail.imageUrl)}/> : <Film size={48} aria-label="No cover available" role="img"/>}
      </div>
      <div className="detail-copy">
        <div className="detail-tags"><span>{KIND_LABELS[detail.kind]}</span>{detail.year ? <span>{detail.year}</span> : null}{detail.airingStatus && <span>{detail.airingStatus}</span>}</div>
        <h3>{detail.title}</h3>
        <div className="detail-meta">
          {detail.rating !== undefined && <span className="source-rating"><Star size={15} fill="currentColor"/>{detail.rating.toFixed(1)} / 10 <small>{PROVIDER_LABELS[detail.provider]}</small></span>}
          {detail.totalEpisodes !== undefined && <span>{detail.totalEpisodes} episodes</span>}{detail.runtimeMinutes ? <span>{detail.runtimeMinutes} min</span> : null}
        </div>
        <details className="detail-description"><summary>About this title</summary><p className="synopsis">{detail.description || 'No description yet. You can still add it to your playlists and keep your place.'}</p>
        <div className="genre-list">{detail.genres.map((g) => <span key={g}>{g}</span>)}</div></details>
        <div className="inline-actions">
          <button className="button secondary small" onClick={() => requestLeave(onLists)}><ListPlus size={16}/>Manage playlists</button>
          {external && <a href={external} target="_blank" rel="noopener noreferrer">View on {PROVIDER_LABELS[detail.provider]}<ExternalLink size={13}/></a>}
        </div>
      </div>
    </div>
    {loading && <p className="helper"><LoaderCircle size={14} className="spin"/>Fetching episode details…</p>}
    {catalogError && <p className="helper">{catalogError} You can still update your saved progress.</p>}
    <form id={formId} ref={form} className="progress-form" onInvalidCapture={event => {
      // Reveal invalid fields before native validation tries to focus them.
      const target = event.target as HTMLElement;
      const disclosure = target.closest('details');
      if (disclosure) disclosure.open = true;
    }} onSubmit={(e) => { e.preventDefault(); save(); }}>
      <fieldset className="progress-fields" aria-disabled={busy} aria-busy={busy}>
        <div className="section-heading"><div><h3>Your progress</h3></div><span className="sync-pill"><Check size={13}/>Shared across your playlists</span></div>
        {conflict && <div className="inline-alert" role="alert">
          <strong>Saved progress has changed.</strong>
          <p>Another window, a restored backup, or a linked duplicate changed this title: {STATUS_LABELS[conflict.progress.status]}, {conflict.progress.episodesWatched} episodes logged. Your edits have not been saved.</p>
          <div className="inline-actions">
            <button type="button" className="button secondary small" onClick={() => {
              baseline.current = conflict; setDraft(conflict.progress); setNumbers(numericDraft(conflict.progress)); setConflict(null);
              dirty.current = false; setSaved(false); setError('');
            }}>Use saved progress</button>
            <button type="button" className="text-button" onClick={() => {
              const changed = changedFields();
              const rebased = rebaseProgressDraft(baseline.current.progress, draft, conflict.progress, changed);
              const nextNumbers = numericDraft(rebased);
              for (const key of numericFields) if (changed.has(key)) nextNumbers[key] = numbers[key];
              baseline.current = conflict;
              setDraft(rebased); setNumbers(nextNumbers); setConflict(null); setError('');
            }}>Keep my current edits</button>
          </div>
          <p className="helper">Keeping your edits brings in newer values for fields you didn't edit. Review the result before saving. Where you both changed the same field, your draft value is kept.</p>
        </div>}
        <label>Watch status<select aria-disabled={busy} value={draft.status} onChange={(e) => patch({ status: e.target.value as WatchProgress['status'] })}>{Object.entries(STATUS_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        <p className="helper">{detail.kind === 'movie' ? (draft.positionMinutes ? `Paused at ${draft.positionMinutes} minutes.` : 'Save your status or mark this movie complete.') : `${draft.episodesWatched} episodes finished${detail.totalEpisodes ? ` · ${detail.totalEpisodes} listed by the catalog` : ''}.`}</p>
          {detail.kind !== 'movie' && !!episodes.length && <label><span id={`${formId}-episode-label`}>Last episode you finished</span><select aria-labelledby={`${formId}-episode-label`} aria-disabled={busy} aria-describedby={`${formId}-season-help`} value={episodes.findIndex((e) => e.season === draft.season && e.number === draft.episode)} onChange={(e) => {
            const index = Number(e.target.value);
            if (index < 0) return;
            const ep = episodes[index];
            patch({ episodesWatched: index + 1, season: ep.season, episode: ep.number, status: draft.status === 'planned' ? 'watching' : draft.status });
          }}><option value={-1}>Choose an episode, or set your place below</option>{seasonEpisodes.map(({ ep, index }) => <option value={index} key={ep.id}>S{ep.season} · E{ep.number}</option>)}</select><span id={`${formId}-season-help`} className="helper">Showing season {draft.season}. Open Adjust count & bookmark to change Last season and browse another season.</span></label>}
        <details className="progress-disclosure">
          <summary>{detail.kind === 'movie' ? 'Resume position' : 'Adjust count & bookmark'}</summary>
        {detail.kind !== 'movie' && <>
          <div className="form-grid thirds">
            <label><span id={`${formId}-count-label`}>Episodes finished</span><input aria-labelledby={`${formId}-count-label`} readOnly={busy} aria-disabled={busy} type="number" min={0} max={1000000} step={1} required aria-describedby={`${formId}-episode-total ${formId}-bookmark-help`} value={numbers.episodesWatched} onChange={(e) => patchNumber('episodesWatched', e.target.value)}/><span id={`${formId}-episode-total`} className="helper">{detail.totalEpisodes ? `${detail.totalEpisodes} listed by the catalog` : 'Total not known yet'}</span></label>
            <label>Last season<input readOnly={busy} aria-disabled={busy} type="number" min={0} max={1000000} step={1} required aria-describedby={`${formId}-bookmark-help`} value={numbers.season} onChange={(e) => patchNumber('season', e.target.value)}/></label>
            <label>Last episode<input readOnly={busy} aria-disabled={busy} type="number" min={0} max={1000000} step={1} required aria-describedby={`${formId}-bookmark-help`} value={numbers.episode} onChange={(e) => patchNumber('episode', e.target.value)}/></label>
          </div>
          <p id={`${formId}-bookmark-help`} className="helper">Episodes finished is your overall count. Season and episode are a manual bookmark; choosing an episode above fills all three.</p>
        </>}
        <div className="form-grid">
          <label>Paused at minute <span className="optional">optional</span><input readOnly={busy} aria-disabled={busy} type="number" min={0} max={100000} step="0.1" value={numbers.positionMinutes} onChange={(e) => patchNumber('positionMinutes', e.target.value)}/></label>
          <div className="form-tip">Progress is saved only when you choose Save progress or Mark complete.</div>
        </div>
        </details>
        <details className="progress-disclosure">
          <summary>Notes & personal rating</summary>
          <label>Your rating <span className="optional">optional</span><select aria-disabled={busy} value={draft.userRating ?? ''} onChange={(e) => patch({ userRating: e.target.value ? Number(e.target.value) : null })}><option value="">Not rated</option>{Array.from({ length: 10 }, (_, i) => <option value={i + 1} key={i}>{i + 1} / 10</option>)}</select></label>
        <label>Notes for next time <span className="optional">optional</span><textarea readOnly={busy} aria-disabled={busy} rows={2} value={draft.notes} maxLength={3000} onChange={(e) => patch({ notes: e.target.value })} placeholder="Anything you want to remember…"/></label>
        </details>


      </fieldset>
    </form>
    {episodePanel && <details className="detail-episodes" open={episodesExpanded} onToggle={event => setEpisodesExpanded(event.currentTarget.open)}><summary>Episode checklist & rewatches</summary>
      {dirty.current && <p className="helper">Save or discard your progress edits above before changing the episode checklist or a viewing session.</p>}
      <fieldset disabled={busy || dirty.current} className="episode-panel-fieldset">{episodePanel}</fieldset>
    </details>}
    <WatchSitesPanel media={detail}/>
    <details className="detail-ratings"><summary>Ratings from other sources</summary><RatingsPanel key={detail.id} imdbId={detail.externalIds?.imdb}/></details>
    {onMerge && <button className="merge-access" onClick={() => requestLeave(onMerge)}><Link2 size={14}/>Link a duplicate title</button>}
  </Dialog>;
}


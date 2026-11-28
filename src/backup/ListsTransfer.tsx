import { previewWatchlistImport } from '../core/watchlist-sharing';
import type { WatchlistImportPlan } from '../core/watchlist-sharing';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Download, Upload } from 'lucide-react';
import { libraryStore } from '../core/store';
import { mergeListsFile, parseListsFile, MAX_LISTS_FILE_BYTES } from '../core/lists-file';
import type { ListsFile, ListsMergePreview } from '../core/lists-file';
import { messageOf } from '../core/errors';
import { saveListsFile } from './recovery';

/** A deliberately small transfer flow; full backups remain a separate choice. */
export function ListsTransfer({ disabled = false, onBusyChange, playlistId, overview = false }: { disabled?: boolean; onBusyChange?: (busy: boolean) => void; playlistId?: string; overview?: boolean }) {
  const { state, ready } = useSyncExternalStore(libraryStore.subscribe, libraryStore.getSnapshot);
  const [busy, setBusy] = useState(false); const lock = useRef(false);
  const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<{ document: ListsFile; counts: ListsMergePreview; revision: number; plan?: WatchlistImportPlan } | null>(null);
  const file = useRef<HTMLInputElement>(null); const cancel = useRef<HTMLButtonElement>(null); const importButton = useRef<HTMLButtonElement>(null);
  // Focus only after React commits enabled controls. A timer can run while the
  // preview is still absent or its fieldset is disabled by the pending read.
  const pendingFocus = useRef<'cancel' | 'import' | null>(null);
  useEffect(() => {
    if (busy || disabled || !ready || !pendingFocus.current) return;
    const target = pendingFocus.current === 'cancel' ? (preview ? cancel.current : null) : importButton.current;
    if (target) { target.focus(); pendingFocus.current = null; }
  }, [busy, disabled, ready, preview]);
  const perform = async (operation: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); onBusyChange?.(true); setError(''); setMessage('');
    try { await operation(); } catch (cause) { setError(messageOf(cause)); }
    finally { lock.current = false; setBusy(false); onBusyChange?.(false); }
  };
  const exportFile = async () => {
    const outcome = await saveListsFile(await (playlistId ? libraryStore.exportWatchlistFile(playlistId) : libraryStore.exportListsFile()));
    setMessage(outcome === 'saved' ? 'Lists file saved.' : outcome === 'canceled' ? 'Save canceled. No lists file was saved.' : 'Lists download started. Check your downloads to confirm it was saved.');
  };
  if (playlistId) return <div>
    <button className="button secondary" disabled={disabled || busy || !ready} aria-describedby="watchlist-export-help" onClick={() => void perform(exportFile)}>
      <Download size={16} /> Export this watchlist
    </button>
    <p className="helper" id="watchlist-export-help">JSON shares this watchlist’s name and ordered titles, not progress, notes, descriptions you wrote, cover images, or links.</p>
    {busy && <p role="status">Preparing lists file…</p>}
    {message && <p role="status">{message}</p>}{error && <p className="error-text" role="alert">{error}</p>}
  </div>;
  return <section className="settings-section" aria-label="Transfer watchlists">
    <h3>{overview ? 'Import a watchlist' : 'Save your lists'}</h3>
    {overview ? <p className="helper">Open a watchlist JSON file to preview it. A new separate watchlist is the default; import stays on this device.</p> : <>
      <p className="helper">Export a JSON file containing your watchlists, title information, and title order. It does not include watched progress, notes, ratings you entered, history, settings, or API keys. Titles outside a watchlist are not included.</p>
      <p className="helper">Choose a filename and location in the Windows Save dialog. Browser downloads follow your browser settings. Import previews the changes and keeps your existing progress and history.</p>
      {!state.playlists.some(list => list.mediaIds.length) && <p className="helper">Your lists currently contain no titles. Export still preserves any empty lists.</p>}
    </>}
    <div className="inline-actions">
      {!overview && <button className="button secondary" disabled={disabled || busy || !ready} onClick={() => void perform(exportFile)}><Download size={16} /> Export lists</button>}
      <button className="button secondary" disabled={disabled || busy || !ready} ref={importButton} onClick={() => file.current?.click()}><Upload size={16} /> {overview ? 'Import watchlist JSON' : 'Import lists'}</button>
    </div>
    <input hidden type="file" accept="application/json,.json" aria-label={overview ? 'Import watchlist JSON file' : 'Import lists file'} ref={file} disabled={disabled || busy || !ready} onChange={event => {
      const selected = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (!selected) return;
      setPreview(null);
      void perform(async () => {
        if (selected.size > MAX_LISTS_FILE_BYTES) throw new Error('This lists file exceeds the 32 MiB limit. Your library was not changed.');
        const document = await parseListsFile(selected);
        await libraryStore.refresh();
        const current = libraryStore.getSnapshot();
        if (current.error) throw new Error(current.error);
        const plan = overview ? previewWatchlistImport(current.state, document) : undefined;
        const counts = plan?.preview ?? mergeListsFile(current.state, document, undefined, 'shared').preview;
        pendingFocus.current = 'cancel';
        setPreview({ document, counts, revision: current.state.revision, plan });
      });
    }} />
    {preview && <fieldset disabled={disabled || busy} aria-label="Confirm lists import">
      <legend>Import lists preview</legend>
      {overview && <label>Import destination
        <select value={preview.plan?.target.mode === 'append' ? preview.plan.target.playlistId : ''} onChange={event => {
          try {
            const target = event.target.value ? { mode: 'append' as const, playlistId: event.target.value } : { mode: 'new' as const };
            const current = libraryStore.getSnapshot().state;
            const plan = previewWatchlistImport(current, preview.document, target);
            setPreview({ ...preview, plan, counts: plan.preview, revision: current.revision }); setError('');
          } catch (cause) { setError(messageOf(cause)); }
        }}>
          <option value="">New separate watchlist(s)</option>
          {state.playlists.map(list => <option key={list.id} value={list.id}>Append to: {list.name}</option>)}
        </select>
      </label>}
      {preview.plan && <><p>Destination: {preview.plan.listNames.join(', ')}</p><p>Titles in file order: {preview.plan.titleNames.slice(0, 20).join(', ')}{preview.plan.titleNames.length > 20 ? ` (and ${preview.plan.titleNames.length - 20} more)` : ''}</p></>}
      <p>{preview.counts.newTitles} new titles, {preview.counts.newLists} new lists, and {preview.counts.memberships} new list memberships. {preview.counts.changedLists} existing lists will gain titles.</p>
      {!overview && <p className="helper">Merge only: existing progress, history, notes, settings, and list order are kept. Matching list IDs receive missing titles at the end; existing list names are kept. New lists with a duplicate name get an “imported” suffix. New titles start as planned, without watched history.</p>}
      {overview && <p className="helper">New separate watchlists are the default. Append changes only the explicitly selected destination and adds missing titles at the end. Existing progress, history, notes, ratings and settings are kept. New titles start as planned.</p>}
      <div className="inline-actions"><button className="button" disabled={state.revision !== preview.revision} onClick={() => void perform(async () => {
        if (preview.plan) await libraryStore.importWatchlistFile(preview.plan);
        else await libraryStore.importListsFile(preview.document, preview.revision);
        pendingFocus.current = 'import'; setPreview(null); setMessage('Lists imported. Existing progress and history were kept.');
      })}>Import these lists</button><button className="button secondary" ref={cancel} onClick={() => { pendingFocus.current = 'import'; setPreview(null); setMessage('Import canceled. Your library was not changed.'); }}>Cancel lists import</button></div>
      {state.revision !== preview.revision && <p className="error-text">Your library changed. Select the file again for a fresh preview.</p>}
    </fieldset>}
    {busy && <p role="status">{preview ? 'Importing lists…' : 'Preparing lists file…'}</p>}
    {message && <p role="status">{message}</p>}{error && <p className="error-text" role="alert">{error}</p>}
  </section>;
}

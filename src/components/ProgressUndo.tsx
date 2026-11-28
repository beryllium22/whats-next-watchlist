import { messageOf } from '../core/errors';
import { useRef, useState, useSyncExternalStore } from 'react';
import { Undo2, X } from 'lucide-react';
import { libraryStore } from '../core/store';
import type { ProgressUndo as UndoReceipt } from '../core/workflows';

export function ProgressUndo() {
  const { undo } = useSyncExternalStore(libraryStore.subscribe, libraryStore.getSnapshot);
  return undo ? <UndoEntry key={`${undo.mediaId}:${undo.expectedRevision}`} undo={undo}/> : null;
}

function UndoEntry({ undo }: { undo: UndoReceipt }) {
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <aside className="progress-undo" aria-label="Undo last progress edit">
    <div><div role="status"><strong>Progress saved: {undo.title}</strong><p className="helper">Undo is available until the next library change. History and unlocked milestones are kept.</p></div>{error && <p className="error-text" role="alert">{error}</p>}</div>
    <button className="button secondary small" aria-disabled={busy} onClick={() => { if (working.current) return; working.current = true; setBusy(true); setError(''); void libraryStore.undoProgress(undo).catch((err) => setError(messageOf(err, 'Undo was not saved.'))).finally(() => { working.current = false; setBusy(false); }); }}><Undo2 size={15}/>{busy ? 'Undoing…' : 'Undo progress'}</button>
    <button className="icon-button" aria-label="Dismiss undo" aria-disabled={busy} onClick={() => { if (!working.current) libraryStore.dismissUndo(); }}><X size={16}/></button>
  </aside>;
}

import { AlertCircle, Check, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { PlaylistRemoval } from '../core/store';

interface ToastProps {
  toast: { message: string; error: boolean };
  setToast: Dispatch<SetStateAction<{ message: string; error: boolean } | null>>;
}
export function Toast({ toast, setToast }: ToastProps) {
  return (
    <div
      className={`toast ${toast.error ? 'toast-error' : ''}`}
      role={toast.error ? 'alert' : 'status'}
    >
      {toast.error ? <AlertCircle size={17} /> : <Check size={17} />}
      <span>{toast.message}</span>
      <button
        className="icon-button"
        aria-label="Dismiss notification"
        onClick={() => setToast(null)}
      >
        <X size={16} />
      </button>
    </div>
  );
}

type PlaylistUndoEntry = { receipt: PlaylistRemoval; keyboard: boolean };
export const PLAYLIST_UNDO_MS = 12_000;

export function PlaylistUndoToast({ entry, hidden, onUndo, onDismiss }: {
  entry: PlaylistUndoEntry;
  hidden: boolean;
  onUndo: (entry: PlaylistUndoEntry) => Promise<void>;
  onDismiss: (entry: PlaylistUndoEntry) => void;
}) {
  const action = useRef<HTMLButtonElement>(null);
  const running = useRef(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const dismiss = useRef(onDismiss);
  useEffect(() => { dismiss.current = onDismiss; }, [onDismiss]);
  useEffect(() => {
    if (entry.keyboard && !hidden && document.activeElement === document.body) action.current?.focus();
  }, [entry, hidden]);
  useEffect(() => {
    if ((!hidden && (hovered || focused)) || busy) return;
    const timer = setTimeout(() => dismiss.current(entry), PLAYLIST_UNDO_MS);
    return () => clearTimeout(timer);
  }, [entry, hidden, hovered, focused, busy]);
  return (
    <div className="toast playlist-undo-toast" hidden={hidden}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
      <span role="status">Removed {entry.receipt.title} from playlist.</span>
      <button type="button" ref={action} className="text-button" aria-disabled={busy} onClick={async () => {
        if (running.current) return;
        running.current = true;
        setBusy(true);
        try { await onUndo(entry); }
        finally { running.current = false; setBusy(false); dismiss.current(entry); }
      }}>{busy ? 'Undoing…' : 'Undo'}</button>
    </div>
  );
}

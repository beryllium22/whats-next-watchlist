import { messageOf } from '../core/errors';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Dialog } from './Dialog';

/** Keep destructive actions open until the transaction commits, with a retryable error. */
export function MutationDialog({ title, confirmLabel, cancelLabel = 'Cancel', busyLabel = 'Saving…', children,
  disabled = false, danger = false, onCommit, onDone, onClose,
}: { title: string; confirmLabel: string; cancelLabel?: string; busyLabel?: string; children: ReactNode;
  disabled?: boolean; danger?: boolean; onCommit: () => Promise<void>; onDone: () => void; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const working = useRef(false);
  const close = () => { if (!working.current) onClose(); };
  return <Dialog title={title} onClose={close}>
    <fieldset disabled={busy} className="progress-fields">
      {children}
      {error && <p className="error-text" role="alert">{error}</p>}
    </fieldset>
      <div className="dialog-actions">
        <button type="button" className="button secondary" aria-disabled={busy} onClick={close}>{cancelLabel}</button>
        <button type="button" className={`button ${danger ? 'danger' : 'primary'}`} disabled={disabled} aria-disabled={busy || disabled}
          onClick={async () => {
            if (working.current || disabled) return;
            working.current = true; setBusy(true); setError('');
            try { await onCommit(); onDone(); }
            catch (error) { setError(messageOf(error, 'The change was not saved. Please try again.')); }
            finally { working.current = false; setBusy(false); }
          }}>{busy ? busyLabel : confirmLabel}</button>
      </div>
  </Dialog>;
}

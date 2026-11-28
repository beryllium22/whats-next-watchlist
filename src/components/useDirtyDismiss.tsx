import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/** Guard only unsaved edits; successful saves call their completion callback directly. */
export function useDirtyDismiss(dirty: boolean, working: RefObject<boolean>) {
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  useEffect(() => { if (leave) keep.current?.focus(); }, [leave]);
  useEffect(() => { if (!dirty) setLeave(null); }, [dirty]);
  const requestLeave = (action: () => void) => {
    if (working.current) return;
    if (!dirty) { action(); return; }
    if (leave) { keep.current?.focus(); return; }
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLeave(() => action);
  };
  const notice = leave && <div className="inline-alert" role="alert">
    <strong>You have unsaved changes.</strong>
    <p>Keep editing, or discard this draft to continue.</p>
    <div className="inline-actions">
      <button ref={keep} type="button" className="button primary" disabled={working.current} onClick={() => {
        if (working.current) return;
        setLeave(null);
        const previous = returnTo.current;
        requestAnimationFrame(() => { if (previous?.isConnected) previous.focus(); });
      }}>Keep editing</button>
      <button type="button" className="button secondary" disabled={working.current} onClick={() => { if (working.current) return; const action = leave; setLeave(null); action(); }}>Discard changes</button>
    </div>
  </div>;
  return { requestLeave, notice };
}

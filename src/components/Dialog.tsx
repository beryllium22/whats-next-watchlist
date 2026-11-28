import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';

export function Dialog({
  title,
  children,
  onClose,
  wide = false,
  footer,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  footer?: ReactNode;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const backdropStart = useRef(false);
  const outside = (x: number, y: number) => {
    const r = ref.current!.getBoundingClientRect();
    return x < r.left || x > r.right || y < r.top || y > r.bottom;
  };
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const el = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    const card = previous?.closest('.media-card');
    const neighbor =
      card?.nextElementSibling?.querySelector<HTMLElement>('.poster-button') ??
      card?.previousElementSibling?.querySelector<HTMLElement>('.poster-button');
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    el.showModal();
    el.querySelector<HTMLElement>('[data-autofocus="true"], [autofocus]')?.focus();
    const close = () => closeRef.current();
    el.addEventListener('close', close);
    return () => {
      el.removeEventListener('close', close);
      el.close();
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      else {
        const fallback = neighbor?.isConnected
          ? neighbor
          : document.querySelector<HTMLElement>('main h1');
        if (fallback) {
          if (!fallback.matches('button, a, input, select, textarea, [tabindex]'))
            fallback.tabIndex = -1;
          fallback.focus({ preventScroll: true });
          fallback.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }
      }
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? 'dialog-wide' : ''} ${footer ? 'dialog-with-footer' : ''}`}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        // Handle Escape before the native close request. Repeated native requests can
        // close a dialog even when its cancel handler kept an unsaved draft open.
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      }}
      onCancel={(event) => {
        event.preventDefault();
        closeRef.current();
      }}
      onPointerDown={(event) => {
        backdropStart.current =
          event.target === ref.current && outside(event.clientX, event.clientY);
      }}
      onPointerCancel={() => {
        backdropStart.current = false;
      }}
      onClick={(event) => {
        const startedOutside = backdropStart.current;
        backdropStart.current = false;
        if (startedOutside && event.target === ref.current && outside(event.clientX, event.clientY))
          onClose();
      }}
    >
      <header className="dialog-header">
        <h2 id={titleId}>{title}</h2>
        <button className="icon-button" aria-label="Close dialog" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      <div className="dialog-body">{children}</div>
      {footer && <footer className="dialog-footer">{footer}</footer>}
    </dialog>
  );
}

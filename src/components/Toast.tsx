import { AlertCircle, Check, X } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';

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

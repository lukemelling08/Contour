import { useEffect } from 'react';
import { CloseIcon } from './icons';

export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'info' | 'error';
}

/** Transient message above the bottom navigation (location errors etc.). */
export function Toast({ toast, onDismiss }: { toast: ToastMessage | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onDismiss, toast.tone === 'error' ? 7000 : 3500);
    return () => clearTimeout(t);
  }, [toast, onDismiss]);

  if (!toast) return null;
  return (
    <div className={`toast toast--${toast.tone ?? 'info'}`} role={toast.tone === 'error' ? 'alert' : 'status'} key={toast.id}>
      <span>{toast.text}</span>
      <button type="button" className="toast__close" aria-label="Dismiss" onClick={onDismiss}>
        <CloseIcon width={18} height={18} />
      </button>
    </div>
  );
}

import { useEffect, useState, type ReactNode } from 'react';
import { errorMessage } from '../util';
import { sfx } from '../juice/audio';
import { haptic, shake } from '../juice/fx';

interface Props {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

/** Modal confirmation. Stays open and shows the error if the action fails. */
export default function ConfirmDialog({ title, children, confirmLabel, danger, onConfirm, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      if (danger) sfx.remove();
      else sfx.placed();
      haptic([10, 30, 20]);
      onClose();
    } catch (e) {
      sfx.error();
      haptic([30, 50, 30]);
      shake(document.querySelector('.dialog'));
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={() => !busy && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="dlg-title" className="dialog-title">{title}</h2>
        <div className="dialog-body">{children}</div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className={danger ? 'btn btn-danger' : 'btn btn-primary'} onClick={confirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

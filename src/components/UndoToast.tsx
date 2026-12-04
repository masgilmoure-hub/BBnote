import { RotateCcw, X } from "lucide-react";
import type { UndoToastState } from "../hooks/useUndoToast";

interface UndoToastProps {
  toast: UndoToastState | null;
  onUndo: () => void;
  onDismiss: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

export function UndoToast({
  toast,
  onUndo,
  onDismiss,
  onMouseEnter,
  onMouseLeave,
}: UndoToastProps) {
  if (!toast) return null;

  return (
    <div
      key={toast.id}
      className="undo-toast"
      role="status"
      aria-live="polite"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <span className="undo-toast-msg" title={toast.message}>
        {toast.message}
      </span>
      <button
        type="button"
        className="undo-toast-btn"
        title="撤销 (Ctrl+Z)"
        onClick={onUndo}
      >
        <RotateCcw size={12} />
        <span>撤销</span>
      </button>
      <button
        type="button"
        className="undo-toast-close"
        aria-label="关闭提示"
        onClick={onDismiss}
      >
        <X size={12} />
      </button>
    </div>
  );
}

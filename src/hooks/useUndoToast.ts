import { useCallback, useEffect, useRef, useState } from "react";

export interface UndoToastState {
  id: number;
  message: string;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

function hasOpenModalDialog(): boolean {
  return Boolean(document.querySelector("dialog[open]"));
}

export function useUndoToast(durationMs = 5000) {
  const [toast, setToast] = useState<UndoToastState | null>(null);
  const undoFnRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<number | null>(null);
  const seqRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const dismissUndo = useCallback(() => {
    clearTimer();
    undoFnRef.current = null;
    setToast(null);
  }, [clearTimer]);

  const scheduleAutoDismiss = useCallback(() => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      undoFnRef.current = null;
      setToast(null);
      timerRef.current = null;
    }, durationMs);
  }, [clearTimer, durationMs]);

  const pushUndo = useCallback(
    (message: string, undo: () => void) => {
      const id = ++seqRef.current;
      undoFnRef.current = undo;
      setToast({ id, message });
      scheduleAutoDismiss();
    },
    [scheduleAutoDismiss]
  );

  const triggerUndo = useCallback(() => {
    const fn = undoFnRef.current;
    if (!fn) return;
    clearTimer();
    undoFnRef.current = null;
    setToast(null);
    fn();
  }, [clearTimer]);

  // Global Ctrl+Z handler when user is not typing inside an input/textarea or modal dialog
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!undoFnRef.current) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") {
        if (isEditableElement(e.target) || hasOpenModalDialog()) return;
        e.preventDefault();
        triggerUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [triggerUndo]);

  useEffect(() => {
    return () => clearTimer();
  }, [clearTimer]);

  return {
    toast,
    pushUndo,
    triggerUndo,
    dismissUndo,
    pauseUndoTimer: clearTimer,
    resumeUndoTimer: scheduleAutoDismiss,
  };
}

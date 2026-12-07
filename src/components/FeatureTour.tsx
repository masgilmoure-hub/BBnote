import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";

export interface TourStep {
  id: string;
  /** CSS selector (or comma-separated fallback selectors) inside the current window */
  targetSelector: string;
  title: string;
  description: string;
  /** Preferred bubble placement relative to highlighted target */
  placement?: "bottom" | "top" | "left" | "right";
}

export const TOUR_VERSION = "v0.5";
export const TOUR_STORAGE_KEYS = {
  todo: `bbnote.tour.${TOUR_VERSION}.todo`,
  notes: `bbnote.tour.${TOUR_VERSION}.notes`,
  weather: `bbnote.tour.${TOUR_VERSION}.weather`,
} as const;

export type TourWindowKey = keyof typeof TOUR_STORAGE_KEYS;

export function hasSeenWindowTour(key: TourWindowKey): boolean {
  try {
    return localStorage.getItem(TOUR_STORAGE_KEYS[key]) === "1";
  } catch {
    return false;
  }
}

export function markWindowTourSeen(key: TourWindowKey): void {
  try {
    localStorage.setItem(TOUR_STORAGE_KEYS[key], "1");
  } catch {
    // ignore storage errors
  }
}

export function resetAllWindowTours(): void {
  try {
    for (const storageKey of Object.values(TOUR_STORAGE_KEYS)) {
      localStorage.removeItem(storageKey);
    }
  } catch {
    // ignore storage errors
  }
}

interface HighlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface FeatureTourProps {
  windowKey: TourWindowKey;
  steps: TourStep[];
  /** Pass false while loading, dialogs open, or overlays active */
  ready: boolean;
  /** Compact layout for small windows like the 324x156 Weather-Clock card */
  compact?: boolean;
  /** Increment to force replaying the tour */
  replayNonce?: number;
  onActiveChange?: (active: boolean) => void;
}

function findFirstVisibleTarget(selector: string): HTMLElement | null {
  const parts = selector
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const part of parts) {
    const el = document.querySelector<HTMLElement>(part);
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return el;
  }
  return null;
}

export function FeatureTour({
  windowKey,
  steps,
  ready,
  compact = false,
  replayNonce = 0,
  onActiveChange,
}: FeatureTourProps) {
  const [active, setActive] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [pageVisible, setPageVisible] = useState(
    () => typeof document === "undefined" || document.visibilityState === "visible"
  );
  const [rect, setRect] = useState<HighlightRect | null>(null);
  const [bubblePos, setBubblePos] = useState<{ top: number; left: number; width: number }>({
    top: 16,
    left: 16,
    width: 248,
  });
  const layerRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const lastHandledReplayRef = useRef(0);

  useEffect(() => {
    const onVis = () => setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Trigger automatically once on first visible visit for this window version
  useEffect(() => {
    if (!ready || !pageVisible || steps.length === 0) return;
    if (hasSeenWindowTour(windowKey)) return;
    const timer = window.setTimeout(() => {
      if (!hasSeenWindowTour(windowKey) && document.visibilityState === "visible") {
        // Mark seen immediately on display so even closing/restarting mid-tour never re-triggers
        markWindowTourSeen(windowKey);
        setStepIdx(0);
        setActive(true);
      }
    }, 520);
    return () => window.clearTimeout(timer);
  }, [ready, pageVisible, steps.length, windowKey]);

  // Explicit replay requested from Settings: consume each replayNonce strictly ONCE
  useEffect(() => {
    if (replayNonce <= lastHandledReplayRef.current) return;
    if (!ready || !pageVisible || steps.length === 0) return;
    lastHandledReplayRef.current = replayNonce;
    markWindowTourSeen(windowKey);
    setStepIdx(0);
    setActive(true);
  }, [replayNonce, ready, pageVisible, steps.length, windowKey]);

  useEffect(() => {
    onActiveChange?.(active);
  }, [active, onActiveChange]);

  const finishTour = useCallback(() => {
    markWindowTourSeen(windowKey);
    setActive(false);
  }, [windowKey]);

  const currentStep = active ? steps[stepIdx] ?? null : null;

  const measureAndPosition = useCallback(() => {
    if (!active || !currentStep) return;
    const layerRect = layerRef.current?.getBoundingClientRect();
    const baseLeft = layerRect?.left ?? 0;
    const baseTop = layerRect?.top ?? 0;
    const vw = layerRect?.width || window.innerWidth;
    const vh = layerRect?.height || window.innerHeight;
    const el = findFirstVisibleTarget(currentStep.targetSelector);
    const pad = compact ? 3 : 5;
    const bubbleW = compact ? Math.min(296, vw - 16) : Math.min(264, vw - 24);
    const measuredH = bubbleRef.current?.offsetHeight;
    const estH = measuredH && measuredH > 40 ? measuredH : compact ? 88 : 134;
    const margin = compact ? 6 : 8;

    if (!el) {
      setRect(null);
      setBubblePos({
        left: Math.max(margin, Math.round((vw - bubbleW) / 2)),
        top: Math.max(margin, Math.round((vh - estH) / 2)),
        width: bubbleW,
      });
      return;
    }

    const r = el.getBoundingClientRect();
    const relTop = r.top - baseTop;
    const relLeft = r.left - baseLeft;
    const hRect: HighlightRect = {
      top: Math.max(4, Math.round(relTop - pad)),
      left: Math.max(4, Math.round(relLeft - pad)),
      width: Math.min(vw - 8, Math.round(r.width + pad * 2)),
      height: Math.min(vh - 8, Math.round(r.height + pad * 2)),
    };
    setRect(hRect);

    const gap = compact ? 6 : 10;
    const pref = currentStep.placement ?? "bottom";
    let top = hRect.top + hRect.height + gap;
    let left = hRect.left + hRect.width / 2 - bubbleW / 2;

    if (pref === "right" && hRect.left + hRect.width + gap + bubbleW <= vw - margin) {
      left = hRect.left + hRect.width + gap;
      top = hRect.top;
    } else if (pref === "left" && hRect.left - gap - bubbleW >= margin) {
      left = hRect.left - gap - bubbleW;
      top = hRect.top;
    } else if (pref === "top" && hRect.top - gap - estH >= margin) {
      top = hRect.top - gap - estH;
    } else if (hRect.top + hRect.height + gap + estH <= vh - margin) {
      top = hRect.top + hRect.height + gap;
    } else if (hRect.top - gap - estH >= margin) {
      top = hRect.top - gap - estH;
    } else {
      top = Math.max(margin, vh - estH - margin);
    }

    left = Math.max(margin, Math.min(Math.round(left), vw - bubbleW - margin));
    top = Math.max(margin, Math.min(Math.round(top), vh - estH - margin));
    setBubblePos({ top, left, width: bubbleW });
  }, [active, compact, currentStep]);

  useLayoutEffect(() => {
    if (!active) return;
    measureAndPosition();
    const onResize = () => measureAndPosition();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
    };
  }, [active, measureAndPosition]);

  // Escape dismisses tour cleanly
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finishTour();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, finishTour]);

  if (!active || !currentStep) return null;

  const isLast = stepIdx >= steps.length - 1;

  return (
    <div
      ref={layerRef}
      className="tour-layer"
      role="dialog"
      aria-label={`新功能引导：${currentStep.title}`}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Backdrop click skips/closes cleanly without trapping the user */}
      <div className="tour-scrim" onClick={finishTour} />

      {rect && (
        <div
          className="tour-spotlight-ring"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }}
        />
      )}

      <div
        ref={bubbleRef}
        className={`tour-bubble ${compact ? "is-compact" : ""}`}
        style={{
          top: bubblePos.top,
          left: bubblePos.left,
          width: bubblePos.width,
        }}
      >
        <div className="tour-bubble-head">
          <div className="tour-head-left">
            <span className="tour-badge">
              <Sparkles size={10} />
              <span>
                {steps.length > 1
                  ? `新功能 ${stepIdx + 1}/${steps.length}`
                  : "新功能"}
              </span>
            </span>
            {compact && <span className="tour-inline-title">{currentStep.title}</span>}
          </div>
          <button
            type="button"
            className="tour-close-btn"
            aria-label="跳过引导"
            title="跳过引导"
            onClick={finishTour}
          >
            <X size={12} />
          </button>
        </div>

        {!compact && <div className="tour-bubble-title">{currentStep.title}</div>}
        <div className="tour-bubble-desc">{currentStep.description}</div>

        <div className="tour-bubble-footer">
          {steps.length > 1 ? (
            <button type="button" className="tour-skip-btn" onClick={finishTour}>
              跳过
            </button>
          ) : (
            <span />
          )}

          <div className="tour-nav-btns">
            {stepIdx > 0 && (
              <button
                type="button"
                className="tour-ghost-btn"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              >
                上一步
              </button>
            )}
            <button
              type="button"
              className="tour-primary-btn"
              onClick={() => {
                if (isLast) {
                  finishTour();
                } else {
                  setStepIdx((i) => Math.min(steps.length - 1, i + 1));
                }
              }}
            >
              {isLast ? "知道了" : "下一步"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

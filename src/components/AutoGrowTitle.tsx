import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";

interface AutoGrowTitleProps
  extends Omit<
    React.TextareaHTMLAttributes<HTMLTextAreaElement>,
    "onChange" | "rows"
  > {
  value: string;
  onChangeValue: (next: string) => void;
  onEnter?: () => void;
  maxRows?: number;
}

/**
 * Single-line-feeling title input that seamlessly wraps and grows vertically
 * when text exceeds box width (up to `maxRows`), while keeping Enter as submit/confirm
 * and stripping accidental newlines from pasted text.
 */
export const AutoGrowTitle = forwardRef<HTMLTextAreaElement, AutoGrowTitleProps>(
  function AutoGrowTitle(
    { value, onChangeValue, onEnter, maxRows = 4, className = "", onKeyDown, ...rest },
    forwardedRef
  ) {
    const innerRef = useRef<HTMLTextAreaElement>(null);
    const lastWidthRef = useRef<number>(0);
    useImperativeHandle(forwardedRef, () => innerRef.current as HTMLTextAreaElement);

    const resize = useCallback(() => {
      const el = innerRef.current;
      if (!el) return;
      el.style.height = "auto";
      const style = window.getComputedStyle(el);
      const lineHeight = parseFloat(style.lineHeight) || 20;
      const paddingTop = parseFloat(style.paddingTop) || 0;
      const paddingBottom = parseFloat(style.paddingBottom) || 0;
      const borderTop = parseFloat(style.borderTopWidth) || 0;
      const borderBottom = parseFloat(style.borderBottomWidth) || 0;
      const borderExtra = style.boxSizing === "border-box" ? borderTop + borderBottom : 0;
      const contentHeight = el.scrollHeight + borderExtra;
      const maxHeight = Math.ceil(
        lineHeight * maxRows + paddingTop + paddingBottom + borderExtra
      );
      const targetHeight = Math.min(contentHeight, maxHeight);
      el.style.height = `${Math.max(1, targetHeight)}px`;
      el.style.overflowY = contentHeight > maxHeight + 1 ? "auto" : "hidden";
    }, [maxRows]);

    useLayoutEffect(() => {
      resize();
    }, [value, resize]);

    // Recalculate height only when container width changes (avoids ResizeObserver feedback loops)
    useEffect(() => {
      const el = innerRef.current;
      if (!el || typeof ResizeObserver === "undefined") return;
      lastWidthRef.current = el.clientWidth;
      let rafId = 0;
      const observer = new ResizeObserver(() => {
        const w = el.clientWidth;
        if (w === lastWidthRef.current) return;
        lastWidthRef.current = w;
        if (rafId) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          resize();
        });
      });
      observer.observe(el);
      return () => {
        if (rafId) window.cancelAnimationFrame(rafId);
        observer.disconnect();
      };
    }, [resize]);

    return (
      <textarea
        ref={innerRef}
        rows={1}
        value={value}
        className={`auto-grow-title scroller ${className}`.trim()}
        onChange={(e) => {
          const singleLine = e.target.value.replace(/[\r\n]+/g, " ");
          onChangeValue(singleLine);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onEnter?.();
            return;
          }
          onKeyDown?.(e);
        }}
        {...rest}
      />
    );
  }
);

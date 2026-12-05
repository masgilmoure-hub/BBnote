import type React from "react";
import { startWindowResizing, type WindowResizeDirection } from "../api/bridge";

interface TopResizeHandlesProps {
  enabled: boolean;
}

/**
 * Restores intuitive top-left, top-right, and top-edge resize hit zones along
 * the visible glass card edge when the transparent 12px snow-roof sky band shifts
 * the card below the OS window's native top resize border.
 */
export function TopResizeHandles({ enabled }: TopResizeHandlesProps) {
  if (!enabled) return null;

  const beginResize =
    (direction: WindowResizeDirection) => (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      void startWindowResizing(direction);
    };

  return (
    <>
      <div
        className="top-resize-handle top-resize-nw"
        onMouseDown={beginResize("NorthWest")}
        aria-hidden="true"
      />
      <div
        className="top-resize-handle top-resize-n"
        onMouseDown={beginResize("North")}
        aria-hidden="true"
      />
      <div
        className="top-resize-handle top-resize-ne"
        onMouseDown={beginResize("NorthEast")}
        aria-hidden="true"
      />
    </>
  );
}

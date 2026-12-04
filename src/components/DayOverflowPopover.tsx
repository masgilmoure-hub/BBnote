import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, Bell, Check, Plus, Repeat, X } from "lucide-react";
import type { SingleDayDetail } from "../utils/calendar";
import type { TodoItem } from "../types/bbnote";
import { formatRecurrenceSummary } from "../utils/recurrence";

interface DayOverflowPopoverProps {
  detail: SingleDayDetail | null;
  anchorRect: DOMRect | null;
  onClose: () => void;
  onToggleDone: (id: string, occurrenceDate?: string) => void;
  onEditOccurrence: (todo: TodoItem, occurrenceDate?: string) => void;
  onAddEventOnDate: (dateKey: string) => void;
  onOpenDayView: (dateKey: string, year: number, month: number) => void;
}

export function DayOverflowPopover({
  detail,
  anchorRect,
  onClose,
  onToggleDone,
  onEditOccurrence,
  onAddEventOnDate,
  onOpenDayView,
}: DayOverflowPopoverProps) {
  const open = Boolean(detail && anchorRect);
  const popRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 12, left: 12 });

  const reposition = useCallback(() => {
    const pop = popRef.current;
    if (!pop || !anchorRect) return;
    const popW = pop.offsetWidth || 268;
    const popH = pop.offsetHeight || 240;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;

    const preferredLeft = anchorRect.left + anchorRect.width / 2 - popW / 2;
    const left = Math.max(margin, Math.min(preferredLeft, vw - popW - margin));

    let top: number;
    if (anchorRect.bottom + 6 + popH <= vh - margin) {
      top = anchorRect.bottom + 6;
    } else if (anchorRect.top - 6 - popH >= margin) {
      top = anchorRect.top - 6 - popH;
    } else {
      top = Math.max(margin, Math.min(anchorRect.top, vh - popH - margin));
    }
    setCoords({ top: Math.round(top), left: Math.round(left) });
  }, [anchorRect]);

  useLayoutEffect(() => {
    const pop = popRef.current;
    if (!pop) return;
    if (open) {
      try {
        if (!pop.matches(":popover-open")) {
          pop.showPopover();
        }
      } catch {
        // Fallback when Popover API is unavailable
      }
      reposition();
    } else {
      try {
        if (pop.matches(":popover-open")) {
          pop.hidePopover();
        }
      } catch {
        // ignore
      }
    }
    return () => {
      try {
        if (pop.matches(":popover-open")) {
          pop.hidePopover();
        }
      } catch {
        // ignore
      }
    };
  }, [open, reposition]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && popRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open, onClose, reposition]);

  return (
    <div
      ref={popRef}
      popover="manual"
      className={`day-overflow-popover ${open ? "is-visible" : ""}`}
      style={{ top: coords.top, left: coords.left }}
    >
      {detail && (
        <>
          <div className="dop-header">
            <div className="dop-title-group">
              <div className="dop-date-row">
                <span className="dop-date">
                  {detail.month}月{detail.day}日
                </span>
                <span className="dop-weekday">{detail.weekdayLabel}</span>
                {detail.holidayBadge && (
                  <span
                    className={`cal-holiday-badge ${
                      detail.holidayBadge === "休" ? "is-rest" : "is-work"
                    }`}
                  >
                    {detail.holidayBadge}
                  </span>
                )}
              </div>
              <div className="dop-sub">
                <span>{detail.lunarFullLabel}</span>
                {detail.festivalTag && (
                  <span className="dop-festival">{detail.festivalTag}</span>
                )}
              </div>
            </div>

            <div className="dop-actions">
              <button
                type="button"
                className="icon-btn"
                title="在此日新建日程"
                aria-label="在此日新建日程"
                onClick={() => {
                  onClose();
                  onAddEventOnDate(detail.dateKey);
                }}
              >
                <Plus size={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="切换到当日专注视图"
                aria-label="查看当日视图"
                onClick={() => {
                  onClose();
                  onOpenDayView(detail.dateKey, detail.year, detail.month);
                }}
              >
                <ArrowUpRight size={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title="关闭"
                aria-label="关闭当日浮窗"
                onClick={onClose}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <div className="dop-list scroller">
            {detail.items.length === 0 ? (
              <div className="dop-empty">当天暂无日程</div>
            ) : (
              detail.items.map((occ) => {
                const item = occ.todo;
                const barColor = item.color || (item.pinned ? "#F59E0B" : "#0EA5E9");
                const repeatSummary = occ.isRecurring
                  ? formatRecurrenceSummary(item.recurrence, item.startDate)
                  : "";
                const reminderDisplay = occ.isRecurring
                  ? item.recurrence?.reminderTime
                  : item.reminderAt?.replace("T", " ");
                const firstLine = item.content
                  ?.trim()
                  .split(/\r?\n/)
                  .find((l) => l.trim())
                  ?.trim();

                return (
                  <div
                    key={occ.occurrenceKey}
                    className={`dop-item ${occ.done ? "is-done" : ""}`}
                    onClick={() => {
                      onClose();
                      onEditOccurrence(item, occ.isRecurring ? occ.startDate : undefined);
                    }}
                  >
                    <span
                      className="dop-item-accent"
                      style={{ backgroundColor: barColor }}
                    />
                    <button
                      type="button"
                      className={`dop-check-btn ${occ.done ? "is-checked" : ""}`}
                      title={
                        occ.done
                          ? occ.isRecurring
                            ? "取消当天完成"
                            : "恢复未完成"
                          : occ.isRecurring
                            ? "一键完成当天"
                            : "一键标记完成"
                      }
                      aria-label={occ.done ? "取消完成" : "标记完成"}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleDone(item.id, occ.isRecurring ? occ.startDate : undefined);
                      }}
                    >
                      <Check size={10} strokeWidth={3} />
                    </button>

                    <div className="dop-item-body">
                      <div className="dop-item-title">
                        <span>{item.title}</span>
                        {occ.isRecurring && (
                          <span className="todo-repeat-badge" title={repeatSummary}>
                            <Repeat size={10} />
                          </span>
                        )}
                      </div>
                      {firstLine && (
                        <div className="dop-item-preview" title={item.content}>
                          {firstLine}
                        </div>
                      )}
                      {(repeatSummary || reminderDisplay) && (
                        <div className="dop-item-meta">
                          {repeatSummary && <span>{repeatSummary}</span>}
                          {reminderDisplay && (
                            <span className="reminder-mini" style={{ marginLeft: 0 }}>
                              <Bell size={10} />
                              {reminderDisplay}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { pad2, parseDateKey, toDateKey } from "../utils/date";
import { WEEKDAY_LABELS } from "../utils/calendar";

interface DatePickerFieldProps {
  id?: string;
  value: string; // "YYYY-MM-DD" or ""
  min?: string; // "YYYY-MM-DD"
  max?: string; // "YYYY-MM-DD"
  placeholder?: string;
  disabled?: boolean;
  clearable?: boolean;
  onChange: (nextDateKey: string) => void;
}

interface PickerCell {
  dateKey: string;
  day: number;
  month: number;
  year: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  isDisabled: boolean;
  monthBoundaryLabel?: string;
}

function buildPickerCells(
  viewYear: number,
  viewMonth: number,
  selectedKey: string,
  todayKey: string,
  min?: string,
  max?: string
): PickerCell[] {
  const firstOfMonth = new Date(viewYear, viewMonth - 1, 1);
  // Monday-based offset: Mon=0 .. Sun=6
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const gridStart = new Date(viewYear, viewMonth - 1, 1 - startOffset);

  const cells: PickerCell[] = [];
  for (let i = 0; i < 42; i++) {
    const cur = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + i
    );
    const y = cur.getFullYear();
    const m = cur.getMonth() + 1;
    const d = cur.getDate();
    const dateKey = `${y}-${pad2(m)}-${pad2(d)}`;
    const inCurrentMonth = y === viewYear && m === viewMonth;
    const isDisabled = Boolean((min && dateKey < min) || (max && dateKey > max));

    cells.push({
      dateKey,
      day: d,
      month: m,
      year: y,
      inCurrentMonth,
      isToday: dateKey === todayKey,
      isSelected: Boolean(selectedKey && dateKey === selectedKey),
      isDisabled,
      monthBoundaryLabel: !inCurrentMonth && d === 1 ? `${m}月` : undefined,
    });
  }
  return cells;
}

export function DatePickerField({
  id,
  value,
  min,
  max,
  placeholder = "选择日期",
  disabled = false,
  clearable = false,
  onChange,
}: DatePickerFieldProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"days" | "months">("days");
  const todayKey = toDateKey(new Date());

  const initialAnchor = useMemo(() => {
    const src = value || min || todayKey;
    const d = parseDateKey(src);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  }, [value, min, todayKey]);

  const [viewYm, setViewYm] = useState(initialAnchor);
  const viewYear = viewYm.year;
  const viewMonth = viewYm.month;
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const lastWheelTsRef = useRef(0);

  const syncAnchorToCurrent = useCallback(() => {
    const src = value || (min && min > todayKey ? min : todayKey);
    const d = parseDateKey(src);
    setViewYm({ year: d.getFullYear(), month: d.getMonth() + 1 });
    setMode("days");
  }, [value, min, todayKey]);

  const reposition = useCallback(() => {
    const trigger = triggerRef.current;
    const pop = popoverRef.current;
    if (!trigger || !pop) return;

    const r = trigger.getBoundingClientRect();
    const popW = pop.offsetWidth || 252;
    const popH = pop.offsetHeight || 284;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;

    const left = Math.max(margin, Math.min(r.left, vw - popW - margin));
    let top: number;
    if (r.bottom + 6 + popH <= vh - margin) {
      top = r.bottom + 6;
    } else if (r.top - 6 - popH >= margin) {
      top = r.top - 6 - popH;
    } else {
      top = Math.max(margin, vh - popH - margin);
    }
    setCoords({ top: Math.round(top), left: Math.round(left) });
  }, []);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);

  // Show/hide native manual popover in the top layer so it floats cleanly above <dialog>
  useLayoutEffect(() => {
    const pop = popoverRef.current;
    if (!pop) return;
    if (open) {
      try {
        if (!pop.matches(":popover-open")) {
          pop.showPopover();
        }
      } catch {
        // Fallback when Popover API is unavailable
      }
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
  }, [open]);

  // Reposition smoothly when opened or switching between day grid and month grid
  useLayoutEffect(() => {
    if (open) {
      reposition();
    }
  }, [open, mode, reposition]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (popoverRef.current?.contains(target) || triggerRef.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const onViewportChange = () => reposition();

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, reposition]);

  const stepMonth = useCallback((delta: number) => {
    setViewYm((prev) => {
      const d = new Date(prev.year, prev.month - 1 + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() + 1 };
    });
  }, []);

  const stepYear = useCallback((delta: number) => {
    setViewYm((prev) => ({ year: prev.year + delta, month: prev.month }));
  }, []);

  // Attach a native non-passive wheel listener so preventDefault reliably stops dialog scrolling
  useEffect(() => {
    if (!open) return;
    const pop = popoverRef.current;
    if (!pop) return;

    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < 4) return;
      e.preventDefault();
      e.stopPropagation();
      const now = Date.now();
      if (now - lastWheelTsRef.current < 130) return;
      lastWheelTsRef.current = now;
      const dir = e.deltaY > 0 ? 1 : -1;
      if (mode === "months") {
        stepYear(dir);
      } else {
        stepMonth(dir);
      }
    };

    pop.addEventListener("wheel", onWheel, { passive: false });
    return () => pop.removeEventListener("wheel", onWheel);
  }, [open, mode, stepMonth, stepYear]);

  const cells = useMemo(
    () => buildPickerCells(viewYear, viewMonth, value, todayKey, min, max),
    [viewYear, viewMonth, value, todayKey, min, max]
  );

  const canSelectToday = Boolean(
    (!min || todayKey >= min) && (!max || todayKey <= max)
  );

  const handleSelectDate = (dateKey: string) => {
    onChange(dateKey);
    setOpen(false);
  };

  const displayText = value ? value.replace(/-/g, "/") : placeholder;

  return (
    <div className="dp-field">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        className={`field-input dp-trigger ${!value ? "is-placeholder" : ""} ${
          open ? "is-open" : ""
        }`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          if (!open) {
            syncAnchorToCurrent();
            setOpen(true);
          } else {
            setOpen(false);
          }
        }}
      >
        <span className="dp-trigger-text">{displayText}</span>
        <Calendar size={14} className="dp-trigger-icon" />
      </button>

      <div
        ref={popoverRef}
        popover="manual"
        data-nested-popover="true"
        className={`dp-popover ${open ? "is-visible" : ""}`}
        style={{ top: coords.top, left: coords.left }}
      >
        <div className="dp-header">
          <button
            type="button"
            className="dp-ym-trigger"
            title={mode === "days" ? "切换年月选择" : "返回日期视图"}
            onClick={() => setMode((m) => (m === "days" ? "months" : "days"))}
          >
            <span>
              {mode === "days" ? `${viewYear}年${viewMonth}月` : `${viewYear}年`}
            </span>
            <ChevronDown
              size={13}
              style={{
                transform: mode === "months" ? "rotate(180deg)" : undefined,
                transition: "transform 140ms ease",
              }}
            />
          </button>

          <div className="dp-nav-btns">
            <button
              type="button"
              className="icon-btn"
              title={mode === "days" ? "上个月（支持滚轮）" : "上一年（支持滚轮）"}
              aria-label={mode === "days" ? "上个月" : "上一年"}
              onClick={() => (mode === "days" ? stepMonth(-1) : stepYear(-1))}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title={mode === "days" ? "下个月（支持滚轮）" : "下一年（支持滚轮）"}
              aria-label={mode === "days" ? "下个月" : "下一年"}
              onClick={() => (mode === "days" ? stepMonth(1) : stepYear(1))}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>

        {mode === "months" ? (
          <div className="dp-month-grid">
            {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
              <button
                key={m}
                type="button"
                className={`dp-month-cell ${m === viewMonth ? "is-active" : ""}`}
                onClick={() => {
                  setViewYm((prev) => ({ year: prev.year, month: m }));
                  setMode("days");
                }}
              >
                {m}月
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="dp-weekdays">
              {WEEKDAY_LABELS.map((w) => (
                <span key={w} className="dp-weekday">
                  {w}
                </span>
              ))}
            </div>
            <div className="dp-days-grid">
              {cells.map((cell) => (
                <button
                  key={cell.dateKey}
                  type="button"
                  disabled={cell.isDisabled}
                  title={`${cell.year}年${cell.month}月${cell.day}日`}
                  className={`dp-day-cell ${
                    cell.inCurrentMonth ? "is-current-month" : "is-other-month"
                  } ${cell.isToday ? "is-today" : ""} ${
                    cell.isSelected ? "is-selected" : ""
                  }`}
                  onClick={() => handleSelectDate(cell.dateKey)}
                >
                  {cell.monthBoundaryLabel ? (
                    <span className="dp-month-tag">{cell.monthBoundaryLabel}</span>
                  ) : (
                    cell.day
                  )}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="dp-footer">
          <span className="dp-wheel-hint">滚轮可切月</span>
          <div className="dp-footer-btns">
            {clearable && value && (
              <button
                type="button"
                className="dp-footer-btn"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                清除
              </button>
            )}
            <button
              type="button"
              className="dp-footer-btn is-primary"
              disabled={!canSelectToday}
              onClick={() => {
                if (!canSelectToday) return;
                handleSelectDate(todayKey);
              }}
            >
              今天
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

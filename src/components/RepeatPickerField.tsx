import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Briefcase,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  Moon,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import type { RecurrenceFrequency, RecurrenceRule } from "../types/bbnote";
import {
  formatRecurrenceSummary,
  getIsoWeekday,
  getLunarDateLabel,
  ISO_WEEKDAY_LABELS,
} from "../utils/recurrence";
import { DatePickerField } from "./DatePickerField";

export interface RepeatPickerValue {
  frequency: "none" | RecurrenceFrequency;
  interval: number;
  weekdays: number[];
  until: string;
}

interface RepeatPickerFieldProps {
  id?: string;
  startDate: string;
  value: RepeatPickerValue;
  disabled?: boolean;
  onChange: (next: RepeatPickerValue) => void;
}

const CUSTOM_UNIT_OPTIONS: Array<{
  value: Exclude<RecurrenceFrequency, "workdays">;
  label: string;
}> = [
  { value: "daily", label: "天" },
  { value: "weekly", label: "周" },
  { value: "monthly", label: "个月" },
  { value: "yearly", label: "年（公历）" },
  { value: "lunar_yearly", label: "年（农历）" },
];

export function RepeatPickerField({
  id,
  startDate,
  value,
  disabled = false,
  onChange,
}: RepeatPickerFieldProps) {
  const [open, setOpen] = useState(false);
  const [subView, setSubView] = useState<"presets" | "custom">("presets");
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  // Local draft inside the Custom sub-panel
  const [customFreq, setCustomFreq] = useState<Exclude<RecurrenceFrequency, "workdays">>("weekly");
  const [customInterval, setCustomInterval] = useState<number>(1);
  const [customWeekdays, setCustomWeekdays] = useState<number[]>([1]);
  const [customUntil, setCustomUntil] = useState<string>("");

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const defaultWeekday = useMemo(
    () => (startDate ? getIsoWeekday(startDate) : 1),
    [startDate]
  );

  const summaryText = useMemo(() => {
    if (value.frequency === "none") return "";
    const rule: RecurrenceRule = {
      frequency: value.frequency,
      interval: value.interval > 1 ? value.interval : undefined,
      weekdays: value.frequency === "weekly" ? value.weekdays : undefined,
      until: value.until || undefined,
    };
    return formatRecurrenceSummary(rule, startDate);
  }, [value, startDate]);

  const reposition = useCallback(() => {
    const trigger = triggerRef.current;
    const pop = popRef.current;
    if (!trigger || !pop) return;
    const r = trigger.getBoundingClientRect();
    const popW = pop.offsetWidth || 248;
    const popH = pop.offsetHeight || 280;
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
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useLayoutEffect(() => {
    const pop = popRef.current;
    if (!pop) return;
    if (open) {
      try {
        if (!pop.matches(":popover-open")) pop.showPopover();
      } catch {
        // ignore
      }
    } else {
      try {
        if (pop.matches(":popover-open")) pop.hidePopover();
      } catch {
        // ignore
      }
    }
    return () => {
      try {
        if (pop.matches(":popover-open")) pop.hidePopover();
      } catch {
        // ignore
      }
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open) reposition();
  }, [open, subView, customFreq, reposition]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (popRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      // Allow interacting with nested DatePickerField popover inside custom view
      if (target.closest("[data-nested-popover='true']")) {
        return;
      }
      setOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Let any nested DatePicker popover close first if open
        const nestedOpen = document.querySelector("[data-nested-popover='true']:popover-open");
        if (nestedOpen) return;
        e.preventDefault();
        e.stopPropagation();
        if (subView === "custom") {
          setSubView("presets");
        } else {
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, subView, reposition]);

  const openCustomPanel = () => {
    const initialFreq: Exclude<RecurrenceFrequency, "workdays"> =
      value.frequency === "none" || value.frequency === "workdays"
        ? "weekly"
        : value.frequency;
    setCustomFreq(initialFreq);
    setCustomInterval(Math.max(1, value.interval || 1));
    setCustomWeekdays(
      value.weekdays.length > 0 ? [...value.weekdays] : [defaultWeekday]
    );
    setCustomUntil(value.until || "");
    setSubView("custom");
  };

  const pickPreset = (freq: RecurrenceFrequency) => {
    onChange({
      frequency: freq,
      interval: 1,
      weekdays: freq === "weekly" ? [defaultWeekday] : [],
      until: "",
    });
    setOpen(false);
  };

  const applyCustom = () => {
    const safeInterval = Math.max(1, Math.min(99, Math.floor(customInterval || 1)));
    onChange({
      frequency: customFreq,
      interval: safeInterval,
      weekdays: customFreq === "weekly" ? customWeekdays : [],
      until: customUntil && startDate && customUntil >= startDate ? customUntil : "",
    });
    setOpen(false);
  };

  const toggleCustomWeekday = (wd: number) => {
    setCustomWeekdays((prev) => {
      const exists = prev.includes(wd);
      if (exists && prev.length <= 1) return prev;
      return exists ? prev.filter((d) => d !== wd) : [...prev, wd].sort((a, b) => a - b);
    });
  };

  const weekdayShort =
    ISO_WEEKDAY_LABELS.find((w) => w.value === defaultWeekday)?.short ?? "";
  const dayNum = startDate ? Number(startDate.slice(8, 10)) : undefined;
  const solarMd =
    startDate && startDate.length >= 10
      ? `${Number(startDate.slice(5, 7))}月${Number(startDate.slice(8, 10))}日`
      : "";
  const lunarMd = startDate ? getLunarDateLabel(startDate) : "";

  const isCustomActive =
    value.frequency !== "none" &&
    (value.interval > 1 ||
      Boolean(value.until) ||
      (value.frequency === "weekly" &&
        (value.weekdays.length > 1 ||
          (value.weekdays.length === 1 && value.weekdays[0] !== defaultWeekday))));

  const isSimplePresetActive = (freq: RecurrenceFrequency) =>
    !isCustomActive && value.frequency === freq;

  return (
    <div className="dp-field">
      <div className="rp-trigger-wrap">
        <button
          ref={triggerRef}
          id={id}
          type="button"
          disabled={disabled}
          className={`field-input dp-trigger ${
            value.frequency === "none" ? "is-placeholder" : ""
          } ${open ? "is-open" : ""}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => {
            if (disabled) return;
            if (!open) {
              setSubView("presets");
              setOpen(true);
            } else {
              setOpen(false);
            }
          }}
        >
          <span className="rp-trigger-left">
            <Repeat
              size={13}
              className={value.frequency !== "none" ? "rp-icon-active" : "dp-trigger-icon"}
            />
            <span className="dp-trigger-text">
              {disabled
                ? "请先选择开始日期"
                : summaryText || "不重复"}
            </span>
          </span>
          <ChevronDown size={13} className="dp-trigger-icon" />
        </button>

        {!disabled && value.frequency !== "none" && (
          <button
            type="button"
            className="rp-clear-btn"
            title="取消重复"
            aria-label="取消重复"
            onClick={() =>
              onChange({ frequency: "none", interval: 1, weekdays: [], until: "" })
            }
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div
        ref={popRef}
        popover="manual"
        className={`rp-popover ${open ? "is-visible" : ""}`}
        style={{ top: coords.top, left: coords.left }}
      >
        {subView === "presets" ? (
          <div className="rp-menu" role="menu">
            <button
              type="button"
              role="menuitem"
              className={`rp-menu-item ${isSimplePresetActive("daily") ? "is-active" : ""}`}
              onClick={() => pickPreset("daily")}
            >
              <Repeat size={14} />
              <span className="rp-menu-label">每天</span>
              {isSimplePresetActive("daily") && <Check size={13} className="rp-check" />}
            </button>

            <button
              type="button"
              role="menuitem"
              className={`rp-menu-item ${isSimplePresetActive("workdays") ? "is-active" : ""}`}
              onClick={() => pickPreset("workdays")}
            >
              <Briefcase size={14} />
              <span className="rp-menu-label">法定工作日</span>
              <span className="rp-menu-hint">跟调休</span>
              {isSimplePresetActive("workdays") && <Check size={13} className="rp-check" />}
            </button>

            <button
              type="button"
              role="menuitem"
              className={`rp-menu-item ${isSimplePresetActive("weekly") ? "is-active" : ""}`}
              onClick={() => pickPreset("weekly")}
            >
              <CalendarDays size={14} />
              <span className="rp-menu-label">每周</span>
              {weekdayShort && <span className="rp-menu-hint">周{weekdayShort}</span>}
              {isSimplePresetActive("weekly") && <Check size={13} className="rp-check" />}
            </button>

            <button
              type="button"
              role="menuitem"
              className={`rp-menu-item ${isSimplePresetActive("monthly") ? "is-active" : ""}`}
              onClick={() => pickPreset("monthly")}
            >
              <CalendarRange size={14} />
              <span className="rp-menu-label">每月</span>
              {dayNum && <span className="rp-menu-hint">{dayNum}日</span>}
              {isSimplePresetActive("monthly") && <Check size={13} className="rp-check" />}
            </button>

            <button
              type="button"
              role="menuitem"
              className={`rp-menu-item ${isSimplePresetActive("yearly") ? "is-active" : ""}`}
              onClick={() => pickPreset("yearly")}
            >
              <Sparkles size={14} />
              <span className="rp-menu-label">每年（公历）</span>
              {solarMd && <span className="rp-menu-hint">{solarMd}</span>}
              {isSimplePresetActive("yearly") && <Check size={13} className="rp-check" />}
            </button>

            <button
              type="button"
              role="menuitem"
              className={`rp-menu-item ${isSimplePresetActive("lunar_yearly") ? "is-active" : ""}`}
              onClick={() => pickPreset("lunar_yearly")}
            >
              <Moon size={14} />
              <span className="rp-menu-label">每年（农历）</span>
              {lunarMd && <span className="rp-menu-hint">{lunarMd.replace(/^农历/, "")}</span>}
              {isSimplePresetActive("lunar_yearly") && <Check size={13} className="rp-check" />}
            </button>

            <div className="rp-divider" />

            <button
              type="button"
              role="menuitem"
              className={`rp-menu-item ${isCustomActive ? "is-active" : ""}`}
              onClick={openCustomPanel}
            >
              <SlidersHorizontal size={14} />
              <span className="rp-menu-label">自定义…</span>
              <span className="rp-menu-hint">间隔 / 多选 / 截止</span>
              {isCustomActive && <Check size={13} className="rp-check" />}
            </button>

            {value.frequency !== "none" && (
              <>
                <div className="rp-divider" />
                <button
                  type="button"
                  role="menuitem"
                  className="rp-menu-item is-danger"
                  onClick={() => {
                    onChange({ frequency: "none", interval: 1, weekdays: [], until: "" });
                    setOpen(false);
                  }}
                >
                  <X size={14} />
                  <span className="rp-menu-label">取消重复</span>
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="rp-custom-panel">
            <div className="rp-custom-header">
              <button
                type="button"
                className="rp-back-btn"
                onClick={() => setSubView("presets")}
              >
                <ArrowLeft size={13} />
                <span>自定义重复</span>
              </button>
            </div>

            <div className="rp-custom-row">
              <span className="rp-custom-label">每</span>
              <input
                type="number"
                min={1}
                max={99}
                aria-label="自定义间隔"
                className="interval-input"
                value={customInterval}
                onChange={(e) => {
                  const n = Number.parseInt(e.target.value, 10);
                  setCustomInterval(Number.isFinite(n) ? Math.max(1, Math.min(99, n)) : 1);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    applyCustom();
                  }
                }}
              />
              <select
                aria-label="重复周期单位"
                className="field-input field-select"
                style={{ flex: 1, padding: "4px 8px", fontSize: 12.5 }}
                value={customFreq}
                onChange={(e) => {
                  const next = e.target.value as Exclude<RecurrenceFrequency, "workdays">;
                  setCustomFreq(next);
                  if (next === "weekly" && customWeekdays.length === 0) {
                    setCustomWeekdays([defaultWeekday]);
                  }
                }}
              >
                {CUSTOM_UNIT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {customFreq === "weekly" && (
              <div className="weekday-chip-row" role="group" aria-label="选择重复星期">
                {ISO_WEEKDAY_LABELS.map((wd) => {
                  const active = customWeekdays.includes(wd.value);
                  return (
                    <button
                      key={wd.value}
                      type="button"
                      className={`weekday-chip ${active ? "is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => toggleCustomWeekday(wd.value)}
                    >
                      {wd.short}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="field-group" style={{ gap: 4 }}>
              <span className="field-label" style={{ fontSize: 11.5 }}>
                截止日期（可选）
              </span>
              <DatePickerField
                value={customUntil}
                min={startDate || undefined}
                clearable
                placeholder="永久重复"
                onChange={setCustomUntil}
              />
            </div>

            <div className="rp-custom-footer">
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "4px 10px", fontSize: 12 }}
                onClick={() => setSubView("presets")}
              >
                返回
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ padding: "4px 12px", fontSize: 12 }}
                onClick={applyCustom}
              >
                应用
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

import { HolidayUtil, Solar } from "lunar-typescript";
import type { RecurrenceFrequency, RecurrenceRule, TodoItem } from "../types/bbnote";
import { addDaysToKey, diffDays, pad2, parseDateKey, toDateKey } from "./date";

export interface CalendarOccurrence {
  occurrenceKey: string;
  todo: TodoItem;
  startDate: string;
  endDate: string;
  done: boolean;
  isRecurring: boolean;
}

export type RecurrencePresetValue = "none" | "biweekly" | RecurrenceFrequency;

export const RECURRENCE_PRESET_OPTIONS: Array<{
  value: RecurrencePresetValue;
  label: string;
}> = [
  { value: "none", label: "不重复" },
  { value: "daily", label: "每天" },
  { value: "workdays", label: "法定工作日" },
  { value: "weekly", label: "每周" },
  { value: "biweekly", label: "每两周" },
  { value: "monthly", label: "每月" },
  { value: "yearly", label: "每年（公历）" },
  { value: "lunar_yearly", label: "每年（农历）" },
];

export const ISO_WEEKDAY_LABELS: Array<{ value: number; short: string }> = [
  { value: 1, short: "一" },
  { value: 2, short: "二" },
  { value: 3, short: "三" },
  { value: 4, short: "四" },
  { value: 5, short: "五" },
  { value: 6, short: "六" },
  { value: 7, short: "日" },
];

export function getRuleInterval(rule?: RecurrenceRule | null): number {
  const n = Math.floor(rule?.interval ?? 1);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 99) : 1;
}

export function getIntervalUnitLabel(frequency: RecurrenceFrequency): string {
  switch (frequency) {
    case "daily":
      return "天";
    case "weekly":
      return "周";
    case "monthly":
      return "个月";
    case "yearly":
    case "lunar_yearly":
      return "年";
    case "workdays":
      return "工作日";
  }
}

/** Returns ISO weekday 1 (Monday) .. 7 (Sunday) for "YYYY-MM-DD". */
export function getIsoWeekday(dateKey: string): number {
  const dow = parseDateKey(dateKey).getDay(); // 0=Sun..6=Sat
  return dow === 0 ? 7 : dow;
}

function startOfIsoWeekKey(dateKey: string): string {
  return addDaysToKey(dateKey, -(getIsoWeekday(dateKey) - 1));
}

/**
 * Chinese legal workday check:
 * - Honors statutory holiday & makeup-workday adjustments via `HolidayUtil`
 * - Gracefully falls back to Monday..Friday when no holiday record exists
 */
export function isChineseLegalWorkday(dateKey: string): boolean {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return false;
  const holiday = HolidayUtil.getHoliday(y, m, d);
  if (holiday) {
    return holiday.isWork();
  }
  const iso = getIsoWeekday(dateKey);
  return iso >= 1 && iso <= 5;
}

function getDaysInSolarMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

interface LunarAnchor {
  anchorLunarYear: number;
  rawMonth: number; // negative if anchor date falls in a leap lunar month
  absMonth: number; // positive 1..12
  day: number; // 1..30
  label: string;
}

function getLunarAnchor(dateKey: string): LunarAnchor | null {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return null;
  const lunar = Solar.fromYmd(y, m, d).getLunar();
  const rawMonth = lunar.getMonth();
  const absMonth = Math.abs(rawMonth);
  const day = lunar.getDay();
  const monthCn = lunar.getMonthInChinese().replace(/^闰/, "");
  return {
    anchorLunarYear: lunar.getYear(),
    rawMonth,
    absMonth,
    day,
    label: `农历${monthCn}月${lunar.getDayInChinese()}`,
  };
}

export function getLunarDateLabel(dateKey: string): string {
  return getLunarAnchor(dateKey)?.label ?? "";
}

export function isSingleDayForcedRule(rule?: RecurrenceRule | null): boolean {
  if (!rule) return false;
  if (rule.frequency === "workdays") return true;
  if (rule.frequency === "daily" && getRuleInterval(rule) <= 1) return true;
  if (rule.frequency === "weekly" && (rule.weekdays?.length ?? 0) > 1) return true;
  return false;
}

export function getEffectiveSpanDays(todo: TodoItem): number {
  if (!todo.startDate) return 0;
  const raw =
    todo.endDate && todo.endDate >= todo.startDate
      ? diffDays(todo.startDate, todo.endDate)
      : 0;
  if (!todo.recurrence) return Math.max(0, raw);
  if (isSingleDayForcedRule(todo.recurrence)) return 0;
  const interval = getRuleInterval(todo.recurrence);
  if (todo.recurrence.frequency === "daily") return Math.min(raw, interval - 1);
  if (todo.recurrence.frequency === "weekly") return Math.min(raw, interval * 7 - 2);
  if (todo.recurrence.frequency === "monthly") return Math.min(raw, 27);
  return Math.min(raw, 30);
}

export function formatRecurrenceSummary(
  rule?: RecurrenceRule | null,
  startDate?: string
): string {
  if (!rule) return "";
  const interval = getRuleInterval(rule);
  const untilSuffix = rule.until ? ` · 至 ${rule.until}` : "";
  switch (rule.frequency) {
    case "daily":
      return `${interval === 1 ? "每天" : `每 ${interval} 天`}${untilSuffix}`;
    case "workdays":
      return `法定工作日（自动跟调休）${untilSuffix}`;
    case "weekly": {
      const wds =
        rule.weekdays && rule.weekdays.length > 0
          ? [...rule.weekdays].sort((a, b) => a - b)
          : startDate
            ? [getIsoWeekday(startDate)]
            : [];
      const labels = wds
        .map((w) => ISO_WEEKDAY_LABELS.find((item) => item.value === w)?.short)
        .filter(Boolean)
        .join("、");
      const prefix = interval === 1 ? "每周" : interval === 2 ? "每两周" : `每 ${interval} 周`;
      return `${prefix}${labels || ""}${untilSuffix}`;
    }
    case "monthly": {
      const day = startDate ? Number(startDate.slice(8, 10)) : undefined;
      const prefix = interval === 1 ? "每月" : `每 ${interval} 个月`;
      return day ? `${prefix} ${day} 日${untilSuffix}` : `${prefix}${untilSuffix}`;
    }
    case "yearly": {
      const prefix = interval === 1 ? "每年" : `每 ${interval} 年`;
      if (startDate && startDate.length >= 10) {
        const m = Number(startDate.slice(5, 7));
        const d = Number(startDate.slice(8, 10));
        return `${prefix} ${m}月${d}日${untilSuffix}`;
      }
      return `${prefix}${untilSuffix}`;
    }
    case "lunar_yearly": {
      const prefix = interval === 1 ? "每年" : `每 ${interval} 年`;
      const lunarLabel = startDate ? getLunarDateLabel(startDate) : "";
      return lunarLabel ? `${prefix}${lunarLabel}${untilSuffix}` : `${prefix}农历${untilSuffix}`;
    }
  }
}

export function matchesRecurrenceStart(
  todo: TodoItem,
  candidateKey: string,
  precomputedLunarAnchor?: LunarAnchor | null
): boolean {
  const rule = todo.recurrence;
  const anchor = todo.startDate;
  if (!rule || !anchor) return false;
  if (candidateKey < anchor) return false;
  if (rule.until && candidateKey > rule.until) return false;
  if (todo.excludedDates?.includes(candidateKey)) return false;

  const interval = getRuleInterval(rule);

  switch (rule.frequency) {
    case "daily": {
      const daysDiff = diffDays(anchor, candidateKey);
      return daysDiff >= 0 && daysDiff % interval === 0;
    }

    case "workdays":
      return isChineseLegalWorkday(candidateKey);

    case "weekly": {
      const weeksDiff = Math.round(
        diffDays(startOfIsoWeekKey(anchor), startOfIsoWeekKey(candidateKey)) / 7
      );
      if (weeksDiff < 0 || weeksDiff % interval !== 0) return false;
      const wds =
        rule.weekdays && rule.weekdays.length > 0
          ? rule.weekdays
          : [getIsoWeekday(anchor)];
      return wds.includes(getIsoWeekday(candidateKey));
    }

    case "monthly": {
      const [ay, am, ad] = anchor.split("-").map(Number);
      const [cy, cm, cd] = candidateKey.split("-").map(Number);
      const monthsDiff = (cy - ay) * 12 + (cm - am);
      if (monthsDiff < 0 || monthsDiff % interval !== 0) return false;
      const maxDay = getDaysInSolarMonth(cy, cm);
      return cd === Math.min(ad, maxDay);
    }

    case "yearly": {
      const [ay, am, ad] = anchor.split("-").map(Number);
      const [cy, cm, cd] = candidateKey.split("-").map(Number);
      const yearsDiff = cy - ay;
      if (yearsDiff < 0 || yearsDiff % interval !== 0 || cm !== am) return false;
      const maxDay = getDaysInSolarMonth(cy, cm);
      return cd === Math.min(ad, maxDay);
    }

    case "lunar_yearly": {
      const lunarAnchor =
        precomputedLunarAnchor !== undefined
          ? precomputedLunarAnchor
          : getLunarAnchor(anchor);
      if (!lunarAnchor) return false;
      const [cy, cm, cd] = candidateKey.split("-").map(Number);
      const candLunar = Solar.fromYmd(cy, cm, cd).getLunar();
      const lunarYearDiff = candLunar.getYear() - lunarAnchor.anchorLunarYear;
      if (lunarYearDiff < 0 || lunarYearDiff % interval !== 0) return false;

      // Apple Lunar Calendar parity: if created on a leap-month date, hit that exact date
      // in the anchor year; in all subsequent years, match the regular (non-leap) month
      // so leap years never double-fire.
      const expectedMonth =
        candLunar.getYear() === lunarAnchor.anchorLunarYear && lunarAnchor.rawMonth < 0
          ? lunarAnchor.rawMonth
          : lunarAnchor.absMonth;
      if (candLunar.getMonth() !== expectedMonth) return false;

      const candDay = candLunar.getDay();
      if (candDay === lunarAnchor.day) return true;
      // Clamp 30th to 29th when that lunar year's month only has 29 days
      if (lunarAnchor.day === 30 && candDay === 29) {
        const nextDayLunar = candLunar.next(1);
        return nextDayLunar.getMonth() !== candLunar.getMonth();
      }
      return false;
    }
  }
}

/**
 * Projects all scheduled todos (both one-off and recurring) into concrete occurrences
 * overlapping `[rangeStart, rangeEnd]` inclusive.
 */
export function expandTodosForRange(
  todos: TodoItem[],
  rangeStart: string,
  rangeEnd: string
): CalendarOccurrence[] {
  const results: CalendarOccurrence[] = [];

  for (const todo of todos) {
    if (!todo.startDate) continue;

    if (!todo.recurrence) {
      const end =
        todo.endDate && todo.endDate >= todo.startDate ? todo.endDate : todo.startDate;
      if (todo.startDate <= rangeEnd && end >= rangeStart) {
        results.push({
          occurrenceKey: todo.id,
          todo,
          startDate: todo.startDate,
          endDate: end,
          done: todo.done,
          isRecurring: false,
        });
      }
      continue;
    }

    const spanDays = getEffectiveSpanDays(todo);
    const earliestCandidate = addDaysToKey(rangeStart, -spanDays);
    const scanStart =
      todo.startDate > earliestCandidate ? todo.startDate : earliestCandidate;
    const scanEnd =
      todo.recurrence.until && todo.recurrence.until < rangeEnd
        ? todo.recurrence.until
        : rangeEnd;

    if (scanStart > scanEnd) continue;

    const lunarAnchor =
      todo.recurrence.frequency === "lunar_yearly"
        ? getLunarAnchor(todo.startDate)
        : null;
    const completedSet = new Set(todo.completedDates ?? []);

    const totalDays = diffDays(scanStart, scanEnd);
    for (let i = 0; i <= totalDays; i++) {
      const cand = addDaysToKey(scanStart, i);
      if (!matchesRecurrenceStart(todo, cand, lunarAnchor)) continue;
      const occEnd = spanDays > 0 ? addDaysToKey(cand, spanDays) : cand;
      if (cand <= rangeEnd && occEnd >= rangeStart) {
        results.push({
          occurrenceKey: `${todo.id}::${cand}`,
          todo,
          startDate: cand,
          endDate: occEnd,
          done: completedSet.has(cand),
          isRecurring: true,
        });
      }
    }
  }

  return results;
}

/**
 * Finds the active or next upcoming uncompleted occurrence start date for a recurring todo,
 * used for left-pane Todo List countdown badges and single-click completion rollover.
 */
export function getActiveOccurrenceDate(
  todo: TodoItem,
  todayKey: string = toDateKey(new Date())
): string | null {
  if (!todo.startDate) return null;
  if (!todo.recurrence) return todo.startDate;

  const spanDays = getEffectiveSpanDays(todo);
  const minScan = addDaysToKey(todayKey, -spanDays);
  const scanStart = todo.startDate > minScan ? todo.startDate : minScan;

  const interval = getRuleInterval(todo.recurrence);
  const lookaheadDays = Math.min(4000, Math.max(400, interval * 400));
  const limitKey = addDaysToKey(scanStart, lookaheadDays);
  const scanEnd =
    todo.recurrence.until && todo.recurrence.until < limitKey
      ? todo.recurrence.until
      : limitKey;

  if (scanStart > scanEnd) return null;

  const lunarAnchor =
    todo.recurrence.frequency === "lunar_yearly"
      ? getLunarAnchor(todo.startDate)
      : null;
  const completedSet = new Set(todo.completedDates ?? []);

  const totalDays = diffDays(scanStart, scanEnd);
  for (let i = 0; i <= totalDays; i++) {
    const cand = addDaysToKey(scanStart, i);
    if (completedSet.has(cand)) continue;
    if (!matchesRecurrenceStart(todo, cand, lunarAnchor)) continue;
    const occEnd = spanDays > 0 ? addDaysToKey(cand, spanDays) : cand;
    if (occEnd >= todayKey) {
      return cand;
    }
  }

  return null;
}

/**
 * Computes the next `"YYYY-MM-DDTHH:mm"` reminder timestamp for a recurring todo
 * strictly after `now` (or equal to current minute if `includeCurrentMinute` is true).
 */
export function computeNextRecurringReminderAt(
  todo: TodoItem,
  now: Date = new Date(),
  includeCurrentMinute = false
): string | undefined {
  const rule = todo.recurrence;
  const timeStr = rule?.reminderTime?.trim();
  if (!rule || !todo.startDate || !timeStr) return undefined;

  const todayKey = toDateKey(now);
  const nowHm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;

  const scanStart = todo.startDate > todayKey ? todo.startDate : todayKey;
  const interval = getRuleInterval(rule);
  const lookaheadDays = Math.min(4000, Math.max(400, interval * 400));
  const limitKey = addDaysToKey(scanStart, lookaheadDays);
  const scanEnd = rule.until && rule.until < limitKey ? rule.until : limitKey;
  if (scanStart > scanEnd) return undefined;

  const lunarAnchor =
    rule.frequency === "lunar_yearly" ? getLunarAnchor(todo.startDate) : null;
  const completedSet = new Set(todo.completedDates ?? []);

  const totalDays = diffDays(scanStart, scanEnd);
  for (let i = 0; i <= totalDays; i++) {
    const cand = addDaysToKey(scanStart, i);
    if (completedSet.has(cand)) continue;
    if (!matchesRecurrenceStart(todo, cand, lunarAnchor)) continue;

    if (cand === todayKey) {
      const stillAhead = includeCurrentMinute ? timeStr >= nowHm : timeStr > nowHm;
      if (!stillAhead) continue;
    }

    return `${cand}T${timeStr}`;
  }

  return undefined;
}

function parseLocalReminderMs(raw?: string): number | null {
  if (!raw || !raw.includes("T")) return null;
  const [datePart, timePart] = raw.split("T");
  const [y, m, d] = datePart.split("-").map(Number);
  const [hh, mm] = timePart.split(":").map(Number);
  if (!y || !m || !d || Number.isNaN(hh) || Number.isNaN(mm)) return null;
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

/**
 * Reconciles recurring reminder schedules after Rust fires a `workdays` / `lunar_yearly`
 * reminder, after PC sleep > 24h, or after midnight rollover. Returns updated array or `null`
 * when everything is already up to date.
 */
export function reconcileRecurringReminders(
  todos: TodoItem[],
  now: Date = new Date()
): TodoItem[] | null {
  const nowMs = now.getTime();
  const todayKey = toDateKey(now);
  const nowStamp = `${todayKey}T${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  let mutated = false;

  const nextTodos = todos.map((t) => {
    if (!t.recurrence?.reminderTime || !t.startDate || t.done) return t;

    const currentOccDate = t.reminderAt?.slice(0, 10);
    const currentIsDoneOrExcluded = Boolean(
      currentOccDate &&
        (t.completedDates?.includes(currentOccDate) ||
          t.excludedDates?.includes(currentOccDate))
    );
    const remMs = parseLocalReminderMs(t.reminderAt);
    const isStaleOver24h = remMs !== null && nowMs - remMs >= 86_400_000;
    const needsAdvance =
      t.reminderFired || !t.reminderAt || currentIsDoneOrExcluded || isStaleOver24h;

    if (!needsAdvance) return t;

    const nextRem = computeNextRecurringReminderAt(t, now, false);
    if (nextRem && nextRem !== t.reminderAt && nextRem > nowStamp) {
      mutated = true;
      return {
        ...t,
        reminderAt: nextRem,
        reminderFired: false,
      };
    }
    return t;
  });

  return mutated ? nextTodos : null;
}

/**
 * Smartly reschedules a recurring (or one-off) todo when dragged on the calendar:
 * - Preserves past occurrences instead of wiping history when dragging a later occurrence
 * - Swaps the dragged weekday for multi-weekday weekly rules so the dropped bar never vanishes
 * - Clears `until` if the new anchor moves past it, and recomputes recurring reminders
 */
export function rescheduleTodoByDrag(
  item: TodoItem,
  targetDateKey: string,
  fromOccurrenceDate?: string,
  now: Date = new Date()
): TodoItem {
  const spanDays = getEffectiveSpanDays(item);
  const nowIso = now.toISOString();

  if (!item.recurrence || !item.startDate) {
    const newEnd = spanDays > 0 ? addDaysToKey(targetDateKey, spanDays) : targetDateKey;
    return {
      ...item,
      startDate: targetDateKey,
      endDate: newEnd,
      updatedAt: nowIso,
    };
  }

  const rule = item.recurrence;
  const fromDate = fromOccurrenceDate || item.startDate;
  if (fromDate === targetDateKey) {
    return item;
  }

  let nextStartDate = item.startDate;
  let nextRule: RecurrenceRule = { ...rule };
  const draggedLaterOccurrence = fromDate > item.startDate;

  switch (rule.frequency) {
    case "daily":
    case "workdays": {
      nextStartDate = targetDateKey;
      break;
    }
    case "weekly": {
      const targetWd = getIsoWeekday(targetDateKey);
      const existingWds =
        rule.weekdays && rule.weekdays.length > 0
          ? rule.weekdays
          : [getIsoWeekday(item.startDate)];
      if (existingWds.length > 1) {
        const fromWd = getIsoWeekday(fromDate);
        const swapped = Array.from(
          new Set(existingWds.map((w) => (w === fromWd ? targetWd : w)))
        ).sort((a, b) => a - b);
        nextRule.weekdays = swapped;
        if (!draggedLaterOccurrence || targetDateKey < item.startDate) {
          nextStartDate = targetDateKey;
        }
      } else {
        nextRule.weekdays = [targetWd];
        if (!draggedLaterOccurrence || targetDateKey < item.startDate) {
          nextStartDate = targetDateKey;
        } else {
          // Shift anchor inside its original week so past weeks stay intact and weekday aligns
          const delta = diffDays(fromDate, targetDateKey);
          nextStartDate = addDaysToKey(item.startDate, delta);
        }
      }
      break;
    }
    case "monthly": {
      if (!draggedLaterOccurrence || targetDateKey < item.startDate) {
        nextStartDate = targetDateKey;
      } else {
        const [ay, am] = item.startDate.split("-").map(Number);
        const targetDay = Number(targetDateKey.slice(8, 10));
        const clampedDay = Math.min(targetDay, getDaysInSolarMonth(ay, am));
        nextStartDate = `${ay}-${pad2(am)}-${pad2(clampedDay)}`;
      }
      break;
    }
    case "yearly": {
      if (!draggedLaterOccurrence || targetDateKey < item.startDate) {
        nextStartDate = targetDateKey;
      } else {
        const ay = Number(item.startDate.slice(0, 4));
        const [, tm, td] = targetDateKey.split("-").map(Number);
        const clampedDay = Math.min(td, getDaysInSolarMonth(ay, tm));
        nextStartDate = `${ay}-${pad2(tm)}-${pad2(clampedDay)}`;
      }
      break;
    }
    case "lunar_yearly": {
      if (!draggedLaterOccurrence || targetDateKey < item.startDate) {
        nextStartDate = targetDateKey;
      } else {
        const delta = diffDays(fromDate, targetDateKey);
        nextStartDate = addDaysToKey(item.startDate, delta);
      }
      break;
    }
  }

  if (nextRule.until && nextStartDate > nextRule.until) {
    nextRule.until = undefined;
  }

  const nextEndDate = spanDays > 0 ? addDaysToKey(nextStartDate, spanDays) : nextStartDate;
  const updated: TodoItem = {
    ...item,
    startDate: nextStartDate,
    endDate: nextEndDate,
    recurrence: nextRule,
    updatedAt: nowIso,
  };

  if (nextRule.reminderTime) {
    updated.reminderAt = computeNextRecurringReminderAt(updated, now, true);
    updated.reminderFired = false;
  }

  return updated;
}

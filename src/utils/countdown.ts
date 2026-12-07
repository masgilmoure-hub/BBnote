import { Lunar, Solar } from "lunar-typescript";
import type { CountdownItem, CountdownRepeat } from "../types/bbnote";
import { diffDays, pad2, parseDateKey } from "./date";

export interface CountdownStatus {
  item: CountdownItem;
  resolvedDate: string; // "YYYY-MM-DD"
  daysDelta: number; // >=0 for future/today countdown or elapsed countup
  isToday: boolean;
  isPast: boolean;
  prefix: string; // e.g. "距" or "已"
  metricLabel: string; // e.g. "还有 12 天" / "就是今天" / "已 36 天"
  shortTag: string; // e.g. "12天" / "今天" / "已36天"
  repeatLabel?: string;
}

function daysInSolarMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function resolveMonthlyNext(targetDate: string, todayKey: string): string {
  const base = parseDateKey(targetDate);
  const desiredDay = base.getDate();
  const today = parseDateKey(todayKey);
  let y = today.getFullYear();
  let m = today.getMonth() + 1;

  for (let i = 0; i < 14; i++) {
    const clampedDay = Math.min(desiredDay, daysInSolarMonth(y, m));
    const candidate = `${y}-${pad2(m)}-${pad2(clampedDay)}`;
    if (candidate >= todayKey) return candidate;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return targetDate;
}

function resolveYearlySolarNext(targetDate: string, todayKey: string): string {
  const base = parseDateKey(targetDate);
  const desiredMonth = base.getMonth() + 1;
  const desiredDay = base.getDate();
  const todayYear = parseDateKey(todayKey).getFullYear();

  for (let y = todayYear; y <= todayYear + 2; y++) {
    const clampedDay = Math.min(desiredDay, daysInSolarMonth(y, desiredMonth));
    const candidate = `${y}-${pad2(desiredMonth)}-${pad2(clampedDay)}`;
    if (candidate >= todayKey) return candidate;
  }
  return targetDate;
}

function resolveYearlyLunarNext(targetDate: string, todayKey: string): string {
  try {
    const base = parseDateKey(targetDate);
    const baseLunar = Solar.fromYmd(
      base.getFullYear(),
      base.getMonth() + 1,
      base.getDate()
    ).getLunar();
    const targetMonth = Math.abs(baseLunar.getMonth());
    const targetDay = baseLunar.getDay();

    const today = parseDateKey(todayKey);
    const todayLunarYear = Solar.fromYmd(
      today.getFullYear(),
      today.getMonth() + 1,
      today.getDate()
    )
      .getLunar()
      .getYear();

    for (let ly = todayLunarYear - 1; ly <= todayLunarYear + 2; ly++) {
      let dayTry = targetDay;
      while (dayTry >= 28) {
        try {
          const lunar = Lunar.fromYmd(ly, targetMonth, dayTry);
          const solar = lunar.getSolar();
          const candidate = `${solar.getYear()}-${pad2(solar.getMonth())}-${pad2(solar.getDay())}`;
          if (candidate >= todayKey) return candidate;
          break;
        } catch {
          dayTry -= 1;
        }
      }
      if (targetDay < 28) {
        try {
          const lunar = Lunar.fromYmd(ly, targetMonth, targetDay);
          const solar = lunar.getSolar();
          const candidate = `${solar.getYear()}-${pad2(solar.getMonth())}-${pad2(solar.getDay())}`;
          if (candidate >= todayKey) return candidate;
        } catch {
          // continue next year
        }
      }
    }
  } catch {
    // fallback safely
  }
  return resolveYearlySolarNext(targetDate, todayKey);
}

export function describeCountdownLunarHint(dateKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return "";
  try {
    const d = parseDateKey(dateKey);
    const lunar = Solar.fromYmd(d.getFullYear(), d.getMonth() + 1, d.getDate()).getLunar();
    return `农历${lunar.getMonthInChinese()}月${lunar.getDayInChinese()}`;
  } catch {
    return "";
  }
}

export function formatCountdownRepeatLabel(repeat: CountdownRepeat): string | undefined {
  switch (repeat) {
    case "monthly":
      return "每月";
    case "yearly":
      return "每年";
    case "lunar_yearly":
      return "农历每年";
    default:
      return undefined;
  }
}

export function computeCountdownStatus(
  item: CountdownItem,
  todayKey: string
): CountdownStatus {
  if (item.mode === "countup") {
    const elapsed = diffDays(item.targetDate, todayKey);
    if (elapsed === 0) {
      return {
        item,
        resolvedDate: item.targetDate,
        daysDelta: 0,
        isToday: true,
        isPast: false,
        prefix: "",
        metricLabel: "就是今天",
        shortTag: "今天",
      };
    }
    if (elapsed > 0) {
      return {
        item,
        resolvedDate: item.targetDate,
        daysDelta: elapsed,
        isToday: false,
        isPast: false,
        prefix: "已",
        metricLabel: `${elapsed} 天`,
        shortTag: `已${elapsed}天`,
      };
    }
    const untilStart = -elapsed;
    return {
      item,
      resolvedDate: item.targetDate,
      daysDelta: untilStart,
      isToday: false,
      isPast: false,
      prefix: "距",
      metricLabel: `还有 ${untilStart} 天`,
      shortTag: `${untilStart}天`,
    };
  }

  let resolvedDate = item.targetDate;
  if (item.repeat === "monthly") {
    resolvedDate = resolveMonthlyNext(item.targetDate, todayKey);
  } else if (item.repeat === "yearly") {
    resolvedDate = resolveYearlySolarNext(item.targetDate, todayKey);
  } else if (item.repeat === "lunar_yearly") {
    resolvedDate = resolveYearlyLunarNext(item.targetDate, todayKey);
  }

  const daysLeft = diffDays(todayKey, resolvedDate);
  const repeatLabel = formatCountdownRepeatLabel(item.repeat);

  if (daysLeft === 0) {
    return {
      item,
      resolvedDate,
      daysDelta: 0,
      isToday: true,
      isPast: false,
      prefix: "",
      metricLabel: "就是今天",
      shortTag: "今天",
      repeatLabel,
    };
  }
  if (daysLeft > 0) {
    return {
      item,
      resolvedDate,
      daysDelta: daysLeft,
      isToday: false,
      isPast: false,
      prefix: "距",
      metricLabel: `还有 ${daysLeft} 天`,
      shortTag: `${daysLeft}天`,
      repeatLabel,
    };
  }

  const passed = -daysLeft;
  return {
    item,
    resolvedDate,
    daysDelta: passed,
    isToday: false,
    isPast: true,
    prefix: "",
    metricLabel: `已过 ${passed} 天`,
    shortTag: `已过${passed}天`,
    repeatLabel,
  };
}

/**
 * Sorts countdowns cleanly: pinned first, then upcoming soonest countdowns,
 * then count-up anniversaries, then past one-off countdowns.
 */
export function sortCountdownStatuses(
  items: CountdownItem[],
  todayKey: string
): CountdownStatus[] {
  const statuses = items.map((item) => computeCountdownStatus(item, todayKey));
  return statuses.sort((a, b) => {
    const aPin = Boolean(a.item.pinned);
    const bPin = Boolean(b.item.pinned);
    if (aPin !== bPin) return aPin ? -1 : 1;

    const aRank =
      a.item.mode === "countdown" ? (a.isPast ? 2 : 0) : 1;
    const bRank =
      b.item.mode === "countdown" ? (b.isPast ? 2 : 0) : 1;
    if (aRank !== bRank) return aRank - bRank;

    return a.daysDelta - b.daysDelta;
  });
}

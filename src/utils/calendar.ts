import { HolidayUtil, Solar } from "lunar-typescript";
import type { TodoItem } from "../types/bbnote";
import { diffDays, pad2, parseDateKey, toDateKey } from "./date";
import { expandTodosForRange, type CalendarOccurrence } from "./recurrence";

export interface CalendarDayInfo {
  dateKey: string;
  year: number;
  month: number;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
  lunarLabel: string;
  isSolarTerm?: boolean;
  festivalTag?: string; // e.g. "国庆节"
  holidayBadge?: "休" | "班";
}

export interface WeekBarSegment {
  occurrenceKey: string;
  todo: TodoItem;
  occurrenceStartDate: string;
  occurrenceEndDate: string;
  done: boolean;
  isRecurring: boolean;
  startCol: number; // 0..6
  span: number; // 1..7
  lane: number; // 0, 1, 2...
  continuesLeft: boolean;
  continuesRight: boolean;
  color: string;
}

export interface WeekRowData {
  days: CalendarDayInfo[];
  segments: WeekBarSegment[];
  maxLanes: number;
}

export const WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"];

function buildDayInfo(date: Date, currentMonth: number, todayKey: string): CalendarDayInfo {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const dateKey = `${year}-${pad2(month)}-${pad2(day)}`;

  const solar = Solar.fromYmd(year, month, day);
  const lunar = solar.getLunar();

  const jieQi = lunar.getJieQi();
  const lunarDay = lunar.getDayInChinese();
  const lunarMonth = lunar.getMonthInChinese();
  const lunarFestivals = lunar.getFestivals();
  const solarFestivals = solar.getFestivals();

  let lunarLabel = lunarDay === "初一" ? `${lunarMonth}月` : lunarDay;
  const isSolarTerm = Boolean(jieQi);
  if (jieQi) {
    lunarLabel = jieQi;
  }

  let holidayBadge: "休" | "班" | undefined;
  let festivalTag: string | undefined;

  const holiday = HolidayUtil.getHoliday(year, month, day);
  if (holiday) {
    holidayBadge = holiday.isWork() ? "班" : "休";
    // Show holiday name banner on the exact target holiday date (like 国庆节 on Oct 1)
    if (!holiday.isWork() && holiday.getTarget() === dateKey) {
      festivalTag = holiday.getName();
    }
  }

  if (!festivalTag) {
    const primaryFest = lunarFestivals[0] || solarFestivals[0];
    if (primaryFest && primaryFest.length <= 5) {
      festivalTag = primaryFest;
    }
  }

  const dow = date.getDay();
  return {
    dateKey,
    year,
    month,
    day,
    inCurrentMonth: month === currentMonth,
    isToday: dateKey === todayKey,
    isWeekend: dow === 0 || dow === 6,
    lunarLabel,
    isSolarTerm,
    festivalTag,
    holidayBadge,
  };
}

export function layoutWeekSegments(
  days: CalendarDayInfo[],
  scheduledTodos: TodoItem[]
): { segments: WeekBarSegment[]; maxLanes: number } {
  const weekStart = days[0].dateKey;
  const weekEnd = days[6].dateKey;

  const occurrences = expandTodosForRange(scheduledTodos, weekStart, weekEnd);
  const overlapping = occurrences.map((occ) => {
    const rawStart = occ.startDate;
    const rawEnd = occ.endDate >= rawStart ? occ.endDate : rawStart;
    const clippedStart = rawStart < weekStart ? weekStart : rawStart;
    const clippedEnd = rawEnd > weekEnd ? weekEnd : rawEnd;
    const startCol = Math.max(0, Math.min(6, diffDays(weekStart, clippedStart)));
    const endCol = Math.max(startCol, Math.min(6, diffDays(weekStart, clippedEnd)));
    const span = endCol - startCol + 1;
    return {
      occurrenceKey: occ.occurrenceKey,
      todo: occ.todo,
      occurrenceStartDate: rawStart,
      occurrenceEndDate: rawEnd,
      done: occ.done,
      isRecurring: occ.isRecurring,
      startCol,
      endCol,
      span,
      continuesLeft: rawStart < weekStart,
      continuesRight: rawEnd > weekEnd,
      color: occ.todo.color || (occ.todo.pinned ? "#F59E0B" : "#0EA5E9"),
    };
  });

  // Pack longer multi-day bars first, then earlier startCol, then pinned
  overlapping.sort((a, b) => {
    if (a.startCol !== b.startCol) return a.startCol - b.startCol;
    if (b.span !== a.span) return b.span - a.span;
    if (a.todo.pinned !== b.todo.pinned) return a.todo.pinned ? -1 : 1;
    return a.todo.createdAt.localeCompare(b.todo.createdAt);
  });

  const laneEndCol: number[] = [];
  const segments: WeekBarSegment[] = [];

  for (const item of overlapping) {
    let assignedLane = -1;
    for (let l = 0; l < laneEndCol.length; l++) {
      if (laneEndCol[l] < item.startCol) {
        assignedLane = l;
        laneEndCol[l] = item.endCol;
        break;
      }
    }
    if (assignedLane === -1) {
      assignedLane = laneEndCol.length;
      laneEndCol.push(item.endCol);
    }
    segments.push({
      occurrenceKey: item.occurrenceKey,
      todo: item.todo,
      occurrenceStartDate: item.occurrenceStartDate,
      occurrenceEndDate: item.occurrenceEndDate,
      done: item.done,
      isRecurring: item.isRecurring,
      startCol: item.startCol,
      span: item.span,
      lane: assignedLane,
      continuesLeft: item.continuesLeft,
      continuesRight: item.continuesRight,
      color: item.color,
    });
  }

  return { segments, maxLanes: laneEndCol.length };
}

export function buildMonthGrid(
  year: number,
  month: number, // 1..12
  todos: TodoItem[]
): WeekRowData[] {
  const todayKey = toDateKey(new Date());
  const firstOfMonth = new Date(year, month - 1, 1);
  // Monday-based offset: Mon=0 .. Sun=6
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const gridStart = new Date(year, month - 1, 1 - startOffset);

  const scheduled = todos.filter((t) => Boolean(t.startDate));
  const weeks: WeekRowData[] = [];

  for (let w = 0; w < 6; w++) {
    const days: CalendarDayInfo[] = [];
    for (let d = 0; d < 7; d++) {
      const cur = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + w * 7 + d
      );
      days.push(buildDayInfo(cur, month, todayKey));
    }
    const { segments, maxLanes } = layoutWeekSegments(days, scheduled);
    weeks.push({ days, segments, maxLanes });
  }

  return weeks;
}

export function buildWeekRow(anchorDateKey: string, todos: TodoItem[]): WeekRowData {
  const todayKey = toDateKey(new Date());
  const anchor = parseDateKey(anchorDateKey);
  const startOffset = (anchor.getDay() + 6) % 7;
  const monday = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - startOffset);
  const activeMonth = anchor.getMonth() + 1;

  const days: CalendarDayInfo[] = [];
  for (let d = 0; d < 7; d++) {
    const cur = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + d);
    days.push(buildDayInfo(cur, activeMonth, todayKey));
  }

  const scheduled = todos.filter((t) => Boolean(t.startDate));
  const { segments, maxLanes } = layoutWeekSegments(days, scheduled);
  return { days, segments, maxLanes };
}

export interface SingleDayDetail extends CalendarDayInfo {
  weekdayLabel: string;
  lunarFullLabel: string;
  items: CalendarOccurrence[];
}

export function buildSingleDayDetail(dateKey: string, todos: TodoItem[]): SingleDayDetail {
  const todayKey = toDateKey(new Date());
  const date = parseDateKey(dateKey);
  const base = buildDayInfo(date, date.getMonth() + 1, todayKey);
  const solar = Solar.fromYmd(base.year, base.month, base.day);
  const lunar = solar.getLunar();
  const weekdayIndex = (date.getDay() + 6) % 7;
  const weekdayLabel = `星期${WEEKDAY_LABELS[weekdayIndex]}`;
  const lunarFullLabel = `农历${lunar.getMonthInChinese()}月${lunar.getDayInChinese()}`;

  const items = expandTodosForRange(todos, dateKey, dateKey).sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.todo.pinned !== b.todo.pinned) return a.todo.pinned ? -1 : 1;
    const aKey = a.todo.recurrence?.reminderTime || a.todo.reminderAt || a.todo.createdAt;
    const bKey = b.todo.recurrence?.reminderTime || b.todo.reminderAt || b.todo.createdAt;
    return aKey.localeCompare(bKey);
  });

  return {
    ...base,
    weekdayLabel,
    lunarFullLabel,
    items,
  };
}

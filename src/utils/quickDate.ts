import { addDaysToKey, diffDays, pad2, toDateKey } from "./date";

export interface QuickDateMatch {
  startDate: string; // "YYYY-MM-DD"
  reminderAt?: string; // "YYYY-MM-DDTHH:mm"
  timeText?: string; // "HH:mm"
  label: string; // Human-friendly preview badge, e.g. "明天 15:00"
  matchedText: string;
}

const CN_WEEKDAY_MAP: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
};

const WEEKDAY_LABELS = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];

function parseChineseSmallNumber(raw: string): number | null {
  if (/^\d+$/.test(raw)) return Number(raw);
  const digits: Record<string, number> = {
    零: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };
  if (raw === "十") return 10;
  if (raw.length === 1 && raw in digits) return digits[raw];
  if (raw.startsWith("十") && raw.length === 2 && raw[1] in digits) {
    return 10 + digits[raw[1]];
  }
  if (raw.endsWith("十") && raw.length === 2 && raw[0] in digits) {
    return digits[raw[0]] * 10;
  }
  if (raw.length === 3 && raw[1] === "十" && raw[0] in digits && raw[2] in digits) {
    return digits[raw[0]] * 10 + digits[raw[2]];
  }
  return null;
}

function getIsoWeekday(d: Date): number {
  const wd = d.getDay();
  return wd === 0 ? 7 : wd;
}

function isValidSolarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const maxDay = new Date(year, month, 0).getDate();
  return day <= maxDay;
}

function adjustHourByPeriod(hour: number, period?: string): number | null {
  if (hour < 0 || hour > 23) return null;
  if (!period) return hour;

  if (period === "凌晨") {
    if (hour === 12) return 0;
    return hour <= 6 ? hour : hour;
  }
  if (period === "早上" || period === "早晨" || period === "上午" || period === "明早" || period === "今早") {
    return hour;
  }
  if (period === "中午") {
    if (hour >= 1 && hour <= 3) return hour + 12;
    return hour;
  }
  if (
    period === "下午" ||
    period === "傍晚" ||
    period === "晚上" ||
    period === "今晚" ||
    period === "明晚"
  ) {
    if (hour >= 1 && hour <= 11) return hour + 12;
    return hour;
  }
  return hour;
}

function formatFriendlyDateLabel(dateKey: string, todayKey: string): string {
  const delta = diffDays(todayKey, dateKey);
  if (delta === 0) return "今天";
  if (delta === 1) return "明天";
  if (delta === 2) return "后天";
  if (delta === 3) return "大后天";
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const wd = WEEKDAY_LABELS[getIsoWeekday(dt)];
  if (delta > 0 && delta <= 13) {
    return `${m}/${d} ${wd}`;
  }
  const todayYear = Number(todayKey.slice(0, 4));
  return y === todayYear ? `${m}月${d}日` : `${y}/${m}/${d}`;
}

/**
 * Parses natural Chinese date/time phrases from a quick-add Todo title.
 * Never modifies the original title — returns schedule metadata only.
 */
export function parseQuickDate(input: string, now: Date = new Date()): QuickDateMatch | null {
  const raw = input.trim();
  if (!raw) return null;

  // Mask URLs so digits/slashes inside links never cause false date hits
  const text = raw.replace(/https?:\/\/\S+/gi, " ");
  const todayKey = toDateKey(now);
  const todayYear = now.getFullYear();

  let resolvedDate: string | null = null;
  const matchedParts: string[] = [];

  // 1. Explicit solar date: "2026年12月25日" / "12月25号" / "12月25日"
  const cnMonthDay = text.match(/(?:(20\d{2})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
  if (cnMonthDay) {
    const explicitYear = cnMonthDay[1] ? Number(cnMonthDay[1]) : null;
    const month = Number(cnMonthDay[2]);
    const day = Number(cnMonthDay[3]);
    let year = explicitYear ?? todayYear;
    if (isValidSolarDate(year, month, day)) {
      let candidate = `${year}-${pad2(month)}-${pad2(day)}`;
      if (!explicitYear && candidate < todayKey) {
        year += 1;
        if (isValidSolarDate(year, month, day)) {
          candidate = `${year}-${pad2(month)}-${pad2(day)}`;
        }
      }
      resolvedDate = candidate;
      matchedParts.push(cnMonthDay[0]);
    }
  }

  // 2. Numeric slash/dash date: "12/25" or "12-25" (bounded so version numbers like v0.5.0 don't match)
  if (!resolvedDate) {
    const slashDate = text.match(/(?:^|[\s,，])(\d{1,2})[/-](\d{1,2})(?=$|[\s,，\u4e00-\u9fa5])/);
    if (slashDate) {
      const month = Number(slashDate[1]);
      const day = Number(slashDate[2]);
      let year = todayYear;
      if (isValidSolarDate(year, month, day)) {
        let candidate = `${year}-${pad2(month)}-${pad2(day)}`;
        if (candidate < todayKey) {
          year += 1;
          if (isValidSolarDate(year, month, day)) {
            candidate = `${year}-${pad2(month)}-${pad2(day)}`;
          }
        }
        resolvedDate = candidate;
        matchedParts.push(slashDate[0].trim());
      }
    }
  }

  // 3. Relative day keywords: 大后天 / 后天 / 明天 / 明日 / 今天 / 今日 / N天后
  if (!resolvedDate) {
    const relWord = text.match(/(大后天|后天|明天|明日|今天|今日|明早|明晚|今早|今晚)/);
    if (relWord) {
      const word = relWord[1];
      if (word === "今天" || word === "今日" || word === "今早" || word === "今晚") {
        resolvedDate = todayKey;
      } else if (word === "明天" || word === "明日" || word === "明早" || word === "明晚") {
        resolvedDate = addDaysToKey(todayKey, 1);
      } else if (word === "后天") {
        resolvedDate = addDaysToKey(todayKey, 2);
      } else if (word === "大后天") {
        resolvedDate = addDaysToKey(todayKey, 3);
      }
      matchedParts.push(word);
    }
  }

  if (!resolvedDate) {
    const nDaysLater = text.match(/(\d{1,2})\s*天后/);
    if (nDaysLater) {
      const n = Number(nDaysLater[1]);
      if (n >= 1 && n <= 90) {
        resolvedDate = addDaysToKey(todayKey, n);
        matchedParts.push(nDaysLater[0]);
      }
    }
  }

  // 4. Weekday phrases: 下下周三 / 下周五 / 下星期一 / 本周四 / 这周二 / 周五 / 星期天
  if (!resolvedDate) {
    const wdMatch = text.match(
      /(下下周|下周|下星期|本周|这周|这星期|周|星期)([一二三四五六日天])/
    );
    if (wdMatch) {
      const prefix = wdMatch[1];
      const targetWd = CN_WEEKDAY_MAP[wdMatch[2]];
      const curWd = getIsoWeekday(now);
      let offset = targetWd - curWd;

      if (prefix === "下下周") {
        offset += 14;
      } else if (prefix === "下周" || prefix === "下星期") {
        offset += 7;
      } else if (prefix === "周" || prefix === "星期") {
        if (offset < 0) offset += 7;
      }
      // "本周"/"这周"/"这星期" keeps exact day within current week
      resolvedDate = addDaysToKey(todayKey, offset);
      matchedParts.push(wdMatch[0]);
    }
  }

  // 5. Optional clock time: "下午3:30", "15:00", "晚上8点半", "上午9点15分", "14点半"
  let timeText: string | undefined;

  const colonTime = text.match(
    /(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|今早|今晚|明早|明晚)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/
  );
  if (colonTime) {
    const period = colonTime[1];
    const rawHour = Number(colonTime[2]);
    const minute = Number(colonTime[3]);
    const hour = adjustHourByPeriod(rawHour, period);
    if (hour !== null && minute >= 0 && minute <= 59) {
      timeText = `${pad2(hour)}:${pad2(minute)}`;
      matchedParts.push(colonTime[0].trim());
    }
  }

  if (!timeText) {
    const periodClock = text.match(
      /(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|今早|今晚|明早|明晚)\s*(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*点(?:\s*(半|(\d{1,2})\s*分?))?/
    );
    if (periodClock) {
      const period = periodClock[1];
      const rawHour = parseChineseSmallNumber(periodClock[2]);
      const minutePart = periodClock[3];
      const minute =
        minutePart === "半"
          ? 30
          : periodClock[4]
            ? Number(periodClock[4])
            : 0;
      if (rawHour !== null && minute >= 0 && minute <= 59) {
        const hour = adjustHourByPeriod(rawHour, period);
        if (hour !== null) {
          timeText = `${pad2(hour)}:${pad2(minute)}`;
          matchedParts.push(periodClock[0].trim());
        }
      }
    }
  }

  if (!timeText) {
    const bareClock = text.match(/(\d{1,2})\s*点(?:\s*(半|(\d{1,2})\s*分?))?/);
    if (bareClock) {
      const rawHour = Number(bareClock[1]);
      const hasMinuteDetail = Boolean(bareClock[2]);
      // Require either an explicit date or minute detail or 0..23 clock context to reduce noise
      if (rawHour >= 0 && rawHour <= 23 && (resolvedDate || hasMinuteDetail || rawHour >= 7)) {
        const minute =
          bareClock[2] === "半"
            ? 30
            : bareClock[3]
              ? Number(bareClock[3])
              : 0;
        if (minute >= 0 && minute <= 59) {
          timeText = `${pad2(rawHour)}:${pad2(minute)}`;
          matchedParts.push(bareClock[0].trim());
        }
      }
    }
  }

  // If only a clock time was provided without an explicit date, default to today (or tomorrow if already passed today)
  if (!resolvedDate && timeText) {
    const [hh, mm] = timeText.split(":").map(Number);
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const targetMins = hh * 60 + mm;
    resolvedDate = targetMins <= nowMins ? addDaysToKey(todayKey, 1) : todayKey;
  }

  if (!resolvedDate) return null;

  const friendlyDate = formatFriendlyDateLabel(resolvedDate, todayKey);
  const label = timeText ? `${friendlyDate} ${timeText}` : friendlyDate;

  return {
    startDate: resolvedDate,
    reminderAt: timeText ? `${resolvedDate}T${timeText}` : undefined,
    timeText,
    label,
    matchedText: matchedParts.join(" "),
  };
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDaysToKey(key: string, days: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + days);
  return toDateKey(d);
}

export function diffDays(fromKey: string, toKey: string): number {
  const a = parseDateKey(fromKey);
  const b = parseDateKey(toKey);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86_400_000);
}

export function formatDisplayDateTime(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export interface CountdownBadge {
  text: string;
  variant: "today" | "soon" | "future" | "overdue";
}

export function getCountdownBadge(
  startDate?: string,
  endDate?: string,
  done?: boolean
): CountdownBadge | null {
  if (!startDate || done) return null;
  const today = toDateKey(new Date());
  const effectiveEnd = endDate && endDate >= startDate ? endDate : startDate;

  if (today >= startDate && today <= effectiveEnd) {
    if (effectiveEnd > today) {
      const left = diffDays(today, effectiveEnd);
      return { text: `进行中·剩${left}天`, variant: "today" };
    }
    return { text: "今天", variant: "today" };
  }

  if (startDate > today) {
    const days = diffDays(today, startDate);
    if (days <= 3) {
      return { text: `还有${days}天`, variant: "soon" };
    }
    if (days <= 30) {
      return { text: `还有${days}天`, variant: "future" };
    }
    return { text: startDate.slice(5), variant: "future" };
  }

  const overdue = diffDays(effectiveEnd, today);
  return { text: `逾期${overdue}天`, variant: "overdue" };
}

export function generateId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

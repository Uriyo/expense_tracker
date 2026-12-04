import type { PeriodType, WeekStart } from './types';

/** All dates in the app are local calendar days written as YYYY-MM-DD. */

export function toISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fromISO(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function todayISO(now: Date = new Date()): string {
  return toISO(now);
}

export function isValidISO(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  return toISO(fromISO(iso)) === iso;
}

export function makeISO(year: number, month1: number, day: number): string | null {
  if (month1 < 1 || month1 > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month1 - 1, day);
  if (d.getMonth() !== month1 - 1 || d.getDate() !== day) return null;
  return toISO(d);
}

export function addDays(iso: string, n: number): string {
  const d = fromISO(iso);
  return toISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}

export function addMonths(iso: string, n: number): string {
  const d = fromISO(iso);
  return toISO(new Date(d.getFullYear(), d.getMonth() + n, 1));
}

/** Whole days from b to a (positive when a is later). */
export function diffDays(a: string, b: string): number {
  const ms = fromISO(a).getTime() - fromISO(b).getTime();
  return Math.round(ms / 86_400_000);
}

export function weekday(iso: string): number {
  return fromISO(iso).getDay();
}

export function startOfWeek(iso: string, weekStart: WeekStart): string {
  const back = (weekday(iso) - weekStart + 7) % 7;
  return addDays(iso, -back);
}

export function startOfMonth(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function endOfMonth(iso: string): string {
  const d = fromISO(iso);
  return toISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

export function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

export interface Period {
  type: PeriodType;
  start: string;
  /** Inclusive. */
  end: string;
}

export function periodOf(type: PeriodType, iso: string, weekStart: WeekStart): Period {
  if (type === 'week') {
    const start = startOfWeek(iso, weekStart);
    return { type, start, end: addDays(start, 6) };
  }
  return { type, start: startOfMonth(iso), end: endOfMonth(iso) };
}

export function shiftPeriod(p: Period, n: number): Period {
  if (p.type === 'week') {
    const start = addDays(p.start, 7 * n);
    return { type: 'week', start, end: addDays(start, 6) };
  }
  const start = addMonths(p.start, n);
  return { type: 'month', start, end: endOfMonth(start) };
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify(options);
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', options);
    fmtCache.set(key, f);
  }
  return f;
}

/** "Fri 4 Dec" */
export function formatShort(iso: string): string {
  return fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(fromISO(iso)).replace(',', '');
}

/** "Friday 4 December" */
export function formatLong(iso: string): string {
  return fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(fromISO(iso)).replace(',', '');
}

/** "4 Dec" */
export function formatDayMonth(iso: string): string {
  return fmt({ day: 'numeric', month: 'short' }).format(fromISO(iso));
}

export function formatWeekdayLong(iso: string): string {
  return fmt({ weekday: 'long' }).format(fromISO(iso));
}

export function formatWeekdayNarrow(iso: string): string {
  return fmt({ weekday: 'narrow' }).format(fromISO(iso));
}

export function formatMonthYear(iso: string): string {
  return fmt({ month: 'long', year: 'numeric' }).format(fromISO(iso));
}

export function formatMonth(iso: string): string {
  return fmt({ month: 'long' }).format(fromISO(iso));
}

/** "Today", "Yesterday", or "Fri 4 Dec". */
export function formatRelativeDay(iso: string, today: string): string {
  const d = diffDays(today, iso);
  if (d === 0) return 'Today';
  if (d === 1) return 'Yesterday';
  return formatShort(iso);
}

/** "30 Nov – 6 Dec" or "December 2026". */
export function formatPeriodDates(p: Period): string {
  if (p.type === 'month') return formatMonthYear(p.start);
  const sameMonth = p.start.slice(0, 7) === p.end.slice(0, 7);
  const from = sameMonth ? String(fromISO(p.start).getDate()) : formatDayMonth(p.start);
  return `${from} – ${formatDayMonth(p.end)}`;
}

/** "This week", "Last week", otherwise the dates. */
export function formatPeriodName(p: Period, today: string, weekStart: WeekStart): string {
  const current = periodOf(p.type, today, weekStart);
  if (p.start === current.start) return p.type === 'week' ? 'This week' : 'This month';
  if (p.start === shiftPeriod(current, -1).start) return p.type === 'week' ? 'Last week' : 'Last month';
  return formatPeriodDates(p);
}

export function isCurrentPeriod(p: Period, today: string): boolean {
  return today >= p.start && today <= p.end;
}

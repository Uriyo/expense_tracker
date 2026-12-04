import { CATEGORY_IDS } from './categories';
import { addDays, daysBetween, diffDays, shiftPeriod, type Period } from './dates';
import type { CategoryId, Expense } from './types';

export interface CategoryTotal {
  id: CategoryId;
  total: number;
  count: number;
  /** 0..1 of the period total. */
  share: number;
  /** Same category in the comparison window of the previous period. */
  previous: number;
}

export interface DayTotal {
  date: string;
  total: number;
  count: number;
}

export interface NoteTotal {
  note: string;
  total: number;
  count: number;
}

export interface Summary {
  period: Period;
  /** Newest first. */
  expenses: Expense[];
  total: number;
  count: number;
  /** One entry per day of the period, including days still ahead. */
  days: DayTotal[];
  /** Largest first; categories with no spending are left out. */
  categories: CategoryTotal[];
  topNotes: NoteTotal[];
  biggest: Expense[];
  totalDays: number;
  /** Days of the period that have happened: all of them once it is over. */
  elapsedDays: number;
  isCurrent: boolean;
  dailyAverage: number;
  noSpendDays: number;
  busiestDay: DayTotal | null;
  previous: {
    period: Period;
    /** The whole previous period. */
    total: number;
    /**
     * What to compare against: the whole previous period, or for a period still
     * in progress, the previous period up to the same day.
     */
    comparable: number;
  };
}

export function sum(list: Expense[]): number {
  return Math.round(list.reduce((acc, e) => acc + e.amount, 0) * 100) / 100;
}

export function inRange(list: Expense[], from: string, to: string): Expense[] {
  return list.filter((e) => e.date >= from && e.date <= to);
}

export function sortNewestFirst(list: Expense[]): Expense[] {
  return [...list].sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));
}

function noteKey(note: string): string {
  return note.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function groupByNote(list: Expense[]): NoteTotal[] {
  const map = new Map<string, NoteTotal>();
  for (const e of list) {
    const key = noteKey(e.note);
    const entry = map.get(key);
    if (entry) {
      entry.total += e.amount;
      entry.count += 1;
    } else {
      map.set(key, { note: e.note, total: e.amount, count: 1 });
    }
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

function totalsByCategory(list: Expense[]): Map<CategoryId, { total: number; count: number }> {
  const map = new Map<CategoryId, { total: number; count: number }>();
  for (const e of list) {
    const entry = map.get(e.category) ?? { total: 0, count: 0 };
    entry.total += e.amount;
    entry.count += 1;
    map.set(e.category, entry);
  }
  return map;
}

export function summarize(all: Expense[], period: Period, today: string): Summary {
  const expenses = sortNewestFirst(inRange(all, period.start, period.end));
  const total = sum(expenses);

  const totalDays = diffDays(period.end, period.start) + 1;
  const isCurrent = today >= period.start && today <= period.end;
  const elapsedDays = today < period.start ? 0 : isCurrent ? diffDays(today, period.start) + 1 : totalDays;

  const byDay = new Map<string, DayTotal>();
  for (const date of daysBetween(period.start, period.end)) byDay.set(date, { date, total: 0, count: 0 });
  for (const e of expenses) {
    const day = byDay.get(e.date)!;
    day.total += e.amount;
    day.count += 1;
  }
  const days = [...byDay.values()];
  const elapsed = days.slice(0, elapsedDays);

  const prevPeriod = shiftPeriod(period, -1);
  const prevAll = inRange(all, prevPeriod.start, prevPeriod.end);
  // A month can be longer than the one before it, so cap the cut-off at its end.
  const cutoff = addDays(prevPeriod.start, Math.max(elapsedDays, 1) - 1);
  const prevComparable = isCurrent ? prevAll.filter((e) => e.date <= cutoff) : prevAll;
  const prevByCategory = totalsByCategory(prevComparable);

  const byCategory = totalsByCategory(expenses);
  const categories: CategoryTotal[] = CATEGORY_IDS.filter((id) => byCategory.has(id))
    .map((id) => ({
      id,
      total: byCategory.get(id)!.total,
      count: byCategory.get(id)!.count,
      share: total > 0 ? byCategory.get(id)!.total / total : 0,
      previous: prevByCategory.get(id)?.total ?? 0,
    }))
    .sort((a, b) => b.total - a.total);

  const busiest = elapsed.reduce<DayTotal | null>((best, d) => (d.total > (best?.total ?? 0) ? d : best), null);

  return {
    period,
    expenses,
    total,
    count: expenses.length,
    days,
    categories,
    topNotes: groupByNote(expenses),
    biggest: [...expenses].sort((a, b) => b.amount - a.amount).slice(0, 5),
    totalDays,
    elapsedDays,
    isCurrent,
    dailyAverage: elapsedDays > 0 ? total / elapsedDays : 0,
    noSpendDays: elapsed.filter((d) => d.count === 0).length,
    busiestDay: busiest,
    previous: { period: prevPeriod, total: sum(prevAll), comparable: sum(prevComparable) },
  };
}

/** Change in a category against the comparison window, for categories on either side. */
export function categoryChanges(summary: Summary, all: Expense[], today: string): { id: CategoryId; delta: number }[] {
  const prev = summarize(all, summary.previous.period, today);
  const ids = new Set<CategoryId>([...summary.categories.map((c) => c.id), ...prev.categories.map((c) => c.id)]);
  const current = new Map(summary.categories.map((c) => [c.id, c]));
  const cutoff = addDays(summary.previous.period.start, Math.max(summary.elapsedDays, 1) - 1);
  const prevList = summary.isCurrent ? prev.expenses.filter((e) => e.date <= cutoff) : prev.expenses;
  const prevTotals = totalsByCategory(prevList);
  return [...ids]
    .map((id) => ({ id, delta: (current.get(id)?.total ?? 0) - (prevTotals.get(id)?.total ?? 0) }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

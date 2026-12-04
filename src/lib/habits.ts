import { learnedKey } from './categories';
import { addDays, diffDays, toISO, weekday } from './dates';
import type { CategoryId, Expense, PaymentMethod } from './types';

/**
 * Patterns in what gets logged, so the app can offer the usual things as
 * one-tap entries and point out a usual one that is missing today.
 * Everything here is worked out from the book itself; nothing is stored.
 */

/** Something logged often enough to offer as a one-tap entry. */
export interface QuickPick {
  note: string;
  amount: number;
  category: CategoryId;
  method?: PaymentMethod;
}

const MINUTE = 60_000;

/** How far back the patterns are looked for. */
const PICK_WINDOW_DAYS = 60;
const HABIT_WINDOW_DAYS = 28;
/** Something logged this recently is not offered again: a second tap would double it. */
const JUST_LOGGED_MS = 20 * MINUTE;

/** Hour of the day an entry was typed in, when it was typed on the day it happened. */
function hourLogged(expense: Expense): number | null {
  const at = new Date(expense.createdAt);
  // Back-filled entries (yesterday's, a statement's) say nothing about the usual time.
  if (toISO(at) !== expense.date) return null;
  return at.getHours() + at.getMinutes() / 60;
}

/** Distance between two times of day, going round midnight if that is shorter. */
function hoursApart(a: number, b: number): number {
  const d = Math.abs(a - b) % 24;
  return Math.min(d, 24 - d);
}

function hourOf(now: Date): number {
  return now.getHours() + now.getMinutes() / 60;
}

/** The most frequent value; ties go to the one seen last. */
function mostCommon<T>(values: T[]): T {
  const counts = new Map<T, number>();
  let best = values[values.length - 1];
  let bestCount = 0;
  for (const value of values) {
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (count >= bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function pickFrom(latest: Expense, amount = latest.amount): QuickPick {
  return { note: latest.note, amount, category: latest.category, ...(latest.method ? { method: latest.method } : {}) };
}

/**
 * The entries most likely to be logged next: ones logged more than once with
 * the same amount, favouring recent ones and ones usually logged around this
 * time of day. One per note, best first.
 */
export function quickPicks(expenses: Expense[], now: Date, limit = 5, skip: string[] = []): QuickPick[] {
  const today = toISO(now);
  const from = addDays(today, -PICK_WINDOW_DAYS);
  const hour = hourOf(now);
  const skipped = new Set(skip.map(learnedKey));
  const groups = new Map<string, Expense[]>();
  for (const expense of expenses) {
    if (expense.date < from || expense.date > today) continue;
    const key = `${learnedKey(expense.note)}|${expense.amount}`;
    const group = groups.get(key);
    if (group) group.push(expense);
    else groups.set(key, [expense]);
  }

  const best = new Map<string, { pick: QuickPick; score: number }>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const latest = group.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    const note = learnedKey(latest.note);
    if (!note || skipped.has(note) || now.getTime() - latest.createdAt < JUST_LOGGED_MS) continue;
    let score = 0;
    for (const expense of group) {
      const recency = 0.5 ** (diffDays(today, expense.date) / 21);
      const logged = hourLogged(expense);
      const timing = logged === null ? 0.6 : 0.35 + Math.exp(-(hoursApart(logged, hour) ** 2) / (2 * 2.5 ** 2));
      score += recency * timing;
    }
    const current = best.get(note);
    if (!current || score > current.score) best.set(note, { pick: pickFrom(latest), score });
  }

  return [...best.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.pick);
}

/** A usual entry that has not been logged today although its usual time has passed. */
export interface MissedHabit extends QuickPick {
  /** Usual time it is logged, in hours since midnight (13.5 is half past one). */
  usualHour: number;
}

/**
 * Things logged on most days (lunch, the morning chai, the ride to work) that
 * are missing today, an hour or more after they are usually logged. Weekday
 * habits are not expected at the weekend.
 */
export function missedHabits(expenses: Expense[], now: Date, limit = 3): MissedHabit[] {
  const today = toISO(now);
  const from = addDays(today, -HABIT_WINDOW_DAYS);
  const hour = hourOf(now);
  const weekend = [0, 6].includes(weekday(today));

  const activeDays = new Set<string>();
  const byNote = new Map<string, Expense[]>();
  const loggedToday = new Set<string>();
  for (const expense of expenses) {
    const note = learnedKey(expense.note);
    if (expense.date === today) loggedToday.add(note);
    if (expense.date < from || expense.date >= today) continue;
    activeDays.add(expense.date);
    const list = byNote.get(note);
    if (list) list.push(expense);
    else byNote.set(note, [expense]);
  }

  const missed: { habit: MissedHabit; days: number }[] = [];
  for (const [note, list] of byNote) {
    if (!note || loggedToday.has(note)) continue;
    const days = new Set(list.map((e) => e.date));
    if (days.size < Math.max(5, activeDays.size * 0.4)) continue;
    const weekdayOnly = [...days].filter((d) => [0, 6].includes(weekday(d))).length <= days.size * 0.1;
    if (weekend && weekdayOnly) continue;
    const hours = list.map(hourLogged).filter((h): h is number => h !== null);
    if (hours.length < 3) continue;
    const usualHour = median(hours);
    if (hour < usualHour + 1) continue;
    const latest = list.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    const amount = mostCommon(list.sort((a, b) => a.createdAt - b.createdAt).map((e) => e.amount));
    missed.push({ habit: { ...pickFrom(latest, amount), usualHour }, days: days.size });
  }
  return missed
    .sort((a, b) => b.days - a.days)
    .slice(0, limit)
    .map((m) => m.habit);
}

/**
 * True when something is logged on most days but nothing was logged for
 * yesterday: a gentle prompt to fill it in while it is still remembered.
 */
export function quietYesterday(expenses: Expense[], now: Date): boolean {
  const today = toISO(now);
  const yesterday = addDays(today, -1);
  const from = addDays(today, -15);
  const days = new Set<string>();
  for (const expense of expenses) {
    if (expense.date === yesterday) return false;
    if (expense.date >= from && expense.date < yesterday) days.add(expense.date);
  }
  // Only for someone who logs on at least 8 of the 14 days before.
  return days.size >= 8;
}

/** "1 pm", "8:30 am": the usual time, for the nudge. */
export function formatHour(hours: number): string {
  const rounded = Math.round(hours * 2) / 2;
  const date = new Date(2000, 0, 1, Math.floor(rounded) % 24, (rounded % 1) * 60);
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', ...(rounded % 1 ? { minute: '2-digit' } : {}) }).format(date);
}

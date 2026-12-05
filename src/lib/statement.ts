import { round2 } from './cart';
import { classify, learnedKey } from './categories';
import { diffDays } from './dates';
import type { ParsedExpense } from './parser';
import type { CategoryId, Expense, PaymentMethod } from './types';

/**
 * A bank or card statement read back against the book: which payments are
 * already logged and which slipped through, to add in one go.
 */

/** A statement file Daybook can read (PDF or CSV), by its type or its name. */
export function isStatementFile(file: File): boolean {
  return /pdf|csv|comma-separated/i.test(file.type) || /\.(pdf|csv)$/i.test(file.name);
}

/** What a payment out of the account was. Only spending is ticked to add by default. */
export type LineKind = 'spend' | 'transfer' | 'cash' | 'card_bill' | 'investment';

export const KIND_LABELS: Record<Exclude<LineKind, 'spend'>, string> = {
  transfer: 'Transfer',
  cash: 'Cash withdrawal',
  card_bill: 'Card bill',
  investment: 'Investment',
};

export interface StatementLine {
  id: string;
  date: string;
  /** Who was paid, cleaned up ("Swiggy", "Ramesh Kumar"). */
  name: string;
  amount: number;
  kind: LineKind;
  category: CategoryId;
  method?: PaymentMethod;
}

export interface Statement {
  /** The bank or card, when it could be told ("HDFC Bank"). */
  source: string;
  lines: StatementLine[];
}

export interface CheckedLine {
  line: StatementLine;
  /** The entries it was matched to, when it is already in the book. */
  logged: Expense[] | null;
}

/** Something already in the book that a statement line can match: one entry, or a cart logged item by item. */
interface Candidate {
  date: string;
  amount: number;
  expenses: Expense[];
}

/**
 * Entries logged together in one go (a cart split into items) get consecutive
 * createdAt values on the same date; the bank sees them as one payment.
 */
function loggedTogether(expenses: Expense[]): Expense[][] {
  const sorted = [...expenses].sort((a, b) => a.createdAt - b.createdAt);
  const groups: Expense[][] = [];
  for (const expense of sorted) {
    const group = groups[groups.length - 1];
    const last = group?.[group.length - 1];
    if (last && last.date === expense.date && expense.createdAt - last.createdAt <= 50) group.push(expense);
    else groups.push([expense]);
  }
  return groups.filter((g) => g.length > 1);
}

/** Close enough to be the same payment: rounding, a small fee, a tip added at the door. */
function sameAmount(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(1, a * 0.02);
}

/**
 * A payment is usually logged on the day; a bank may post it a few days
 * later, and a card statement later still. Logged up to 4 days before the
 * statement date, or 1 day after, counts.
 */
function closeInTime(statementDate: string, loggedDate: string): boolean {
  const days = diffDays(statementDate, loggedDate);
  return days >= -1 && days <= 4;
}

/** Pairs each statement line with what is already logged for it, at most once each. */
export function checkStatement(lines: StatementLine[], expenses: Expense[]): CheckedLine[] {
  const candidates: Candidate[] = [
    ...expenses.map((e) => ({ date: e.date, amount: e.amount, expenses: [e] })),
    ...loggedTogether(expenses).map((group) => ({
      date: group[0].date,
      amount: round2(group.reduce((total, e) => total + e.amount, 0)),
      expenses: group,
    })),
  ];
  const used = new Set<string>();
  const result = new Map<string, Expense[]>();
  // Oldest first, so a repeated payment (the same chai every day) pairs off day by day.
  for (const line of [...lines].sort((a, b) => a.date.localeCompare(b.date))) {
    let best: { candidate: Candidate; score: number } | null = null;
    for (const candidate of candidates) {
      if (!sameAmount(line.amount, candidate.amount) || !closeInTime(line.date, candidate.date)) continue;
      if (candidate.expenses.some((e) => used.has(e.id))) continue;
      const score = Math.abs(diffDays(line.date, candidate.date)) + Math.abs(line.amount - candidate.amount) / line.amount;
      if (!best || score < best.score) best = { candidate, score };
    }
    if (best) {
      for (const e of best.candidate.expenses) used.add(e.id);
      result.set(line.id, best.candidate.expenses);
    }
  }
  return lines.map((line) => ({ line, logged: result.get(line.id) ?? null }));
}

/** Whether a line is ticked to add when the statement is first shown. */
export function addByDefault(checked: CheckedLine): boolean {
  return checked.logged === null && checked.line.kind === 'spend';
}

/**
 * The category for a payment read by Gemini: one the person taught Daybook for
 * that name wins, then Gemini's, then (when Gemini said "other") the keyword list.
 */
export function readCategory(name: string, read: CategoryId, learned: Record<string, CategoryId>): CategoryId {
  return learned[learnedKey(name)] ?? (read === 'other' ? classify(name, learned) : read);
}

/** The entries to log for the ticked lines. */
export function linesToExpenses(lines: StatementLine[], learned: Record<string, CategoryId>): ParsedExpense[] {
  return lines.map((line) => ({
    amount: line.amount,
    note: line.name,
    category: readCategory(line.name, line.category, learned),
    date: line.date,
    ...(line.method ? { method: line.method } : {}),
  }));
}

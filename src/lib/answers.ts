import { categoryName } from './categories';
import { formatMoney } from './money';
import type { Query } from './parser';
import { inRange, sum } from './stats';
import type { ChatMessage, Expense, Settings } from './types';

export const HELP_TEXT =
  'Tell me what you spent, in your own words: “coffee 150, auto 80” or “paid 1200 for electricity yesterday”. ' +
  'Ask “how much on food this week?”, “biggest expense this month?” or “weekly report”. ' +
  'Say “undo” to remove the last entry, or tap any row to change it.';

export const UNKNOWN_TEXT = 'No amount found in that message. Try “lunch 250”, or ask “how much this week?”';

export const INCOME_TEXT = 'That reads as money coming in, so nothing was logged. Daybook tracks spending only.';

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function matching(query: Query, expenses: Expense[]): Expense[] {
  let list = inRange(expenses, query.from, query.to);
  if (query.category) list = list.filter((e) => e.category === query.category);
  if (query.search) {
    const needle = query.search.toLowerCase();
    list = list.filter((e) => e.note.toLowerCase().includes(needle));
  }
  return list;
}

function subject(query: Query): string {
  if (query.category) return categoryName(query.category);
  if (query.search) return `“${query.search}”`;
  return 'Spent';
}

export type Answer =
  | { kind: 'text'; text: string; amount?: number }
  | { kind: 'entries'; title: string; expenseIds: string[] };

/** The reply to a total or "biggest" question. Reports are handled by the caller. */
export function answerQuery(query: Query, expenses: Expense[]): Answer {
  const list = matching(query, expenses);
  const what = subject(query);

  if (list.length === 0) {
    const about = query.category
      ? ` for ${categoryName(query.category).toLowerCase()}`
      : query.search
        ? ` matching “${query.search}”`
        : '';
    return { kind: 'text', text: `Nothing logged${about} ${query.label}.` };
  }

  if (query.type === 'biggest') {
    const top = [...list].sort((a, b) => b.amount - a.amount).slice(0, 3);
    const scope = what === 'Spent' ? '' : ` in ${what.toLowerCase()}`;
    return { kind: 'entries', title: `Biggest${scope} ${query.label}`, expenseIds: top.map((e) => e.id) };
  }

  return {
    kind: 'text',
    text: `${what} ${query.label}, across ${plural(list.length, 'expense', 'expenses')}.`,
    amount: sum(list),
  };
}

/** The expenses the last "logged" message added that are still in the book. */
export function lastLogged(messages: ChatMessage[], expenses: Expense[]): Expense[] {
  const byId = new Map(expenses.map((e) => [e.id, e]));
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'app' || m.kind !== 'entries' || !m.logged) continue;
    const found = m.expenseIds.map((id) => byId.get(id)).filter((e): e is Expense => e !== undefined);
    if (found.length > 0) return found;
  }
  return [];
}

export function removedText(removed: Expense[], settings: Settings): string {
  const parts = removed.map((e) => `${e.note} (${formatMoney(e.amount, settings.currency)})`);
  const list = parts.length <= 2 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `Removed ${list}.`;
}

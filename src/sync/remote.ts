import { isCategoryId } from '../lib/categories';
import { isValidISO } from '../lib/dates';
import { CURRENCIES } from '../lib/money';
import type { CategoryId, ChatMessage, Expense, PaymentMethod, SyncedSettings } from '../lib/types';

/**
 * The database as the sync engine sees it. The real one is Supabase
 * (supabaseRemote.ts); tests use an in-memory one with the same rules.
 */
export interface Remote {
  /** Inserts or overwrites; also brings a soft-deleted expense back. */
  upsertExpenses(rows: ExpenseUpload[]): Promise<void>;
  /** Soft delete: the rows stay, marked deleted, so other devices hear about it. */
  deleteExpenses(ids: string[]): Promise<void>;
  /** Every expense row changed after `since` (all of them when null), deleted ones included. */
  pullExpenses(since: string | null): Promise<ExpenseRow[]>;
  /**
   * The ids of every expense that is not deleted. A row removed outright (in
   * the dashboard or with SQL) leaves nothing behind to download, so this is
   * how a device finds out it is gone.
   */
  listExpenseIds(): Promise<string[]>;

  upsertMessages(rows: MessageUpload[]): Promise<void>;
  /** With a cursor: every row changed after it. Without: the newest `limit` messages. */
  pullMessages(since: string | null, limit: number): Promise<MessageRow[]>;

  pullProfile(): Promise<ProfileRow | null>;
  /** Returns the row's new updated_at. */
  pushProfile(profile: ProfileUpload): Promise<string>;

  /** Soft-deletes every expense and message of this account. */
  eraseAll(): Promise<void>;
}

export interface ExpenseUpload {
  id: string;
  amount: number;
  note: string;
  category: string;
  date: string;
  method: string | null;
  created_at: string;
  deleted_at: null;
}

export interface ExpenseRow extends Omit<ExpenseUpload, 'deleted_at'> {
  updated_at: string;
  deleted_at: string | null;
}

export interface MessageUpload {
  id: string;
  at: string;
  body: ChatMessage;
  deleted_at: null;
}

export interface MessageRow {
  id: string;
  at: string;
  body: unknown;
  updated_at: string;
  deleted_at: string | null;
}

export interface ProfileUpload {
  settings: SyncedSettings;
  learned: Record<string, CategoryId>;
}

export interface ProfileRow {
  settings: unknown;
  learned: unknown;
  updated_at: string;
}

const METHODS: PaymentMethod[] = ['cash', 'upi', 'card', 'bank', 'wallet'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// Validation: used for stored data, backups and rows coming from the database.
// Anything that does not fit is dropped rather than trusted.
// ---------------------------------------------------------------------------

export function cleanExpense(raw: unknown): Expense | null {
  if (!isRecord(raw)) return null;
  const { id, amount, note, category, date, createdAt, method } = raw;
  if (typeof id !== 'string' || typeof amount !== 'number' || !(amount > 0) || !Number.isFinite(amount)) return null;
  if (typeof date !== 'string' || !isValidISO(date)) return null;
  return {
    id,
    amount,
    note: typeof note === 'string' && note.trim() ? note : 'Expense',
    category: isCategoryId(category) ? category : 'other',
    date,
    createdAt: typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : Date.now(),
    method: METHODS.includes(method as PaymentMethod) ? (method as PaymentMethod) : undefined,
  };
}

export function cleanMessage(raw: unknown): ChatMessage | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.at !== 'number') return null;
  if (raw.role === 'user') return typeof raw.text === 'string' ? (raw as unknown as ChatMessage) : null;
  if (raw.role !== 'app') return null;
  if (raw.kind === 'entries') return Array.isArray(raw.expenseIds) ? (raw as unknown as ChatMessage) : null;
  if (raw.kind === 'text') return typeof raw.text === 'string' ? (raw as unknown as ChatMessage) : null;
  if (raw.kind === 'report') {
    const okType = raw.periodType === 'week' || raw.periodType === 'month';
    return okType && typeof raw.start === 'string' && isValidISO(raw.start) ? (raw as unknown as ChatMessage) : null;
  }
  return null;
}

export function cleanLearned(raw: unknown): Record<string, CategoryId> {
  const learned: Record<string, CategoryId> = {};
  if (isRecord(raw)) {
    for (const [key, value] of Object.entries(raw)) if (isCategoryId(value)) learned[key] = value;
  }
  return learned;
}

/** The synced settings found in `raw`; a missing or invalid one is left out. */
export function cleanSyncedSettings(raw: unknown): Partial<SyncedSettings> {
  const out: Partial<SyncedSettings> = {};
  if (!isRecord(raw)) return out;
  if (CURRENCIES.some((c) => c.code === raw.currency)) out.currency = raw.currency as string;
  if (raw.weekStart === 0 || raw.weekStart === 1) out.weekStart = raw.weekStart;
  if (raw.monthlyBudget === null) out.monthlyBudget = null;
  else if (typeof raw.monthlyBudget === 'number' && raw.monthlyBudget > 0) out.monthlyBudget = raw.monthlyBudget;
  return out;
}

// ---------------------------------------------------------------------------
// Between the app's shapes and the database's rows
// ---------------------------------------------------------------------------

export function expenseToRow(expense: Expense): ExpenseUpload {
  return {
    id: expense.id,
    amount: expense.amount,
    note: expense.note.slice(0, 200),
    category: expense.category,
    date: expense.date,
    method: expense.method ?? null,
    created_at: new Date(expense.createdAt).toISOString(),
    deleted_at: null,
  };
}

export function rowToExpense(row: ExpenseRow): Expense | null {
  return cleanExpense({
    id: row.id,
    amount: Number(row.amount),
    note: row.note,
    category: row.category,
    date: row.date,
    createdAt: Date.parse(row.created_at),
    method: row.method ?? undefined,
  });
}

export function messageToRow(message: ChatMessage): MessageUpload {
  return { id: message.id, at: new Date(message.at).toISOString(), body: message, deleted_at: null };
}

export function rowToMessage(row: MessageRow): ChatMessage | null {
  const message = cleanMessage(row.body);
  // The row's own id is the one the database keyed it by; trust that over the body.
  return message && message.id === row.id ? message : null;
}

/** The later of two database timestamps; either may be null. */
export function laterOf(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

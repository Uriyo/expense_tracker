import { learnedKey } from '../lib/categories';
import { CURRENCIES, defaultCurrency } from '../lib/money';
import type { AppData, ChatMessage, EntriesMessage, Expense, Settings, SyncState } from '../lib/types';
import { MAX_MESSAGES, type SyncResult } from '../sync/engine';
import { cleanExpense, cleanLearned, cleanMessage } from '../sync/remote';

/**
 * All of the app's state changes, with no React in sight so they can be tested
 * directly. Besides the change itself, each action records what the database
 * has not been told yet (see SyncState) once the book is linked to an account.
 */

export function newId(): string {
  // randomUUID needs a secure context; the fallback covers plain-http previews.
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function defaultSettings(): Settings {
  const language = typeof navigator !== 'undefined' ? navigator.language : 'en-IN';
  return {
    currency: defaultCurrency(language),
    weekStart: 1,
    monthlyBudget: null,
    voiceLang: language || 'en-IN',
    theme: 'system',
    apiKey: '',
    model: 'claude-opus-5-5',
    geminiKey: '',
  };
}

export function emptySync(): SyncState {
  return {
    userId: null,
    stamp: 0,
    dirtyExpenses: {},
    deletedExpenses: {},
    dirtyMessages: {},
    dirtyProfile: 0,
    cursors: { expenses: null, messages: null, profile: null },
    lastSyncedAt: null,
  };
}

export function emptyData(): AppData {
  return {
    version: 1,
    expenses: [],
    messages: [],
    settings: defaultSettings(),
    learned: {},
    reportMarks: {},
    sync: emptySync(),
  };
}

// ---------------------------------------------------------------------------
// Reading stored data and backups
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanSettings(raw: unknown): Settings {
  const base = defaultSettings();
  if (!isRecord(raw)) return base;
  return {
    currency: CURRENCIES.some((c) => c.code === raw.currency) ? (raw.currency as string) : base.currency,
    weekStart: raw.weekStart === 0 ? 0 : 1,
    monthlyBudget: typeof raw.monthlyBudget === 'number' && raw.monthlyBudget > 0 ? raw.monthlyBudget : null,
    voiceLang: typeof raw.voiceLang === 'string' && raw.voiceLang ? raw.voiceLang : base.voiceLang,
    theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : 'system',
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey : '',
    model: raw.model === 'claude-haiku-5-5' ? 'claude-haiku-5-5' : 'claude-opus-5-5',
    geminiKey: typeof raw.geminiKey === 'string' ? raw.geminiKey : '',
  };
}

function cleanStamps(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isRecord(raw)) {
    for (const [id, stamp] of Object.entries(raw)) if (typeof stamp === 'number') out[id] = stamp;
  }
  return out;
}

function cleanSync(raw: unknown): SyncState {
  const base = emptySync();
  if (!isRecord(raw) || typeof raw.userId !== 'string') return base;
  const cursors = isRecord(raw.cursors) ? raw.cursors : {};
  const cursor = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null);
  return {
    userId: raw.userId,
    stamp: typeof raw.stamp === 'number' ? raw.stamp : 0,
    dirtyExpenses: cleanStamps(raw.dirtyExpenses),
    deletedExpenses: cleanStamps(raw.deletedExpenses),
    dirtyMessages: cleanStamps(raw.dirtyMessages),
    dirtyProfile: typeof raw.dirtyProfile === 'number' ? raw.dirtyProfile : 0,
    cursors: { expenses: cursor(cursors.expenses), messages: cursor(cursors.messages), profile: cursor(cursors.profile) },
    lastSyncedAt: typeof raw.lastSyncedAt === 'number' ? raw.lastSyncedAt : null,
  };
}

/** Accepts anything (stored data, an imported backup) and returns valid data or null. */
export function sanitize(raw: unknown): AppData | null {
  if (!isRecord(raw) || !Array.isArray(raw.expenses)) return null;
  const expenses = raw.expenses.map(cleanExpense).filter((e): e is Expense => e !== null);
  const messages = (Array.isArray(raw.messages) ? raw.messages : [])
    .map(cleanMessage)
    .filter((m): m is ChatMessage => m !== null)
    .slice(-MAX_MESSAGES);
  const marks = isRecord(raw.reportMarks) ? raw.reportMarks : {};
  return {
    version: 1,
    expenses,
    messages,
    settings: cleanSettings(raw.settings),
    learned: cleanLearned(raw.learned),
    reportMarks: {
      week: typeof marks.week === 'string' ? marks.week : undefined,
      month: typeof marks.month === 'string' ? marks.month : undefined,
    },
    sync: cleanSync(raw.sync),
  };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type Action =
  | { type: 'message'; message: ChatMessage }
  | { type: 'retryUsed'; id: string }
  | { type: 'log'; expenses: Expense[]; message: EntriesMessage }
  | { type: 'updateExpense'; expense: Expense }
  | { type: 'deleteExpenses'; ids: string[]; message?: ChatMessage }
  | { type: 'settings'; patch: Partial<Settings> }
  | { type: 'reportMarks'; marks: AppData['reportMarks']; messages: ChatMessage[] }
  /** Restore a backup. A linked book stays linked and merges with the account. */
  | { type: 'replace'; data: AppData }
  /** Empty the book on this device. `unlink` also forgets which account it belonged to. */
  | { type: 'clear'; unlink?: boolean }
  /** First sign-in on this device: everything already here is queued for upload. */
  | { type: 'syncLinked'; userId: string }
  | { type: 'syncApplied'; result: SyncResult; at: number };

const SYNCED_KEYS = ['currency', 'weekStart', 'monthlyBudget'] as const;

interface Touched {
  expenses?: string[];
  deletedExpenses?: string[];
  messages?: string[];
  profile?: boolean;
}

/** Records local changes as waiting for upload. A book with no account tracks nothing. */
function touch(sync: SyncState, touched: Touched): SyncState {
  if (sync.userId === null) return sync;
  const stamp = sync.stamp + 1;
  const next: SyncState = { ...sync, stamp };
  if (touched.expenses?.length) {
    next.dirtyExpenses = { ...next.dirtyExpenses };
    for (const id of touched.expenses) next.dirtyExpenses[id] = stamp;
  }
  if (touched.deletedExpenses?.length) {
    next.dirtyExpenses = { ...next.dirtyExpenses };
    next.deletedExpenses = { ...next.deletedExpenses };
    for (const id of touched.deletedExpenses) {
      delete next.dirtyExpenses[id];
      next.deletedExpenses[id] = stamp;
    }
  }
  if (touched.messages?.length) {
    next.dirtyMessages = { ...next.dirtyMessages };
    for (const id of touched.messages) next.dirtyMessages[id] = stamp;
  }
  if (touched.profile) next.dirtyProfile = stamp;
  return next;
}

/** Oldest first. Two messages in the same millisecond keep question before answer. */
function sortMessages(messages: ChatMessage[]): ChatMessage[] {
  const rank = (m: ChatMessage) => (m.role === 'user' ? 0 : 1);
  return [...messages].sort((a, b) => a.at - b.at || rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Appends messages, skipping any whose id is already in the thread. */
function append(state: AppData, added: ChatMessage[]): { messages: ChatMessage[]; ids: string[] } {
  const known = new Set(state.messages.map((m) => m.id));
  const fresh = added.filter((m) => !known.has(m.id));
  if (fresh.length === 0) return { messages: state.messages, ids: [] };
  return { messages: [...state.messages, ...fresh].slice(-MAX_MESSAGES), ids: fresh.map((m) => m.id) };
}

function linkTo(data: AppData, userId: string, profileToo: boolean): AppData {
  const stamps = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, 1]));
  return {
    ...data,
    sync: {
      ...emptySync(),
      userId,
      stamp: 1,
      dirtyExpenses: stamps(data.expenses.map((e) => e.id)),
      dirtyMessages: stamps(data.messages.map((m) => m.id)),
      dirtyProfile: profileToo ? 1 : 0,
    },
  };
}

/** Drops the entries that were uploaded, unless they changed again while the upload ran. */
function settle(waiting: Record<string, number>, uploaded: Record<string, number>): Record<string, number> {
  const left: Record<string, number> = {};
  for (const [id, stamp] of Object.entries(waiting)) if (uploaded[id] !== stamp) left[id] = stamp;
  return left;
}

function sameExpense(a: Expense, b: Expense): boolean {
  return (
    a.amount === b.amount &&
    a.note === b.note &&
    a.category === b.category &&
    a.date === b.date &&
    a.createdAt === b.createdAt &&
    a.method === b.method
  );
}

function applySync(state: AppData, result: SyncResult, at: number): AppData {
  const before = state.sync;
  if (before.userId === null) return state;

  const dirtyExpenses = settle(before.dirtyExpenses, result.pushed.expenses);
  const deletedExpenses = settle(before.deletedExpenses, result.pushed.deletedExpenses);
  const dirtyMessages = settle(before.dirtyMessages, result.pushed.messages);
  let dirtyProfile = before.dirtyProfile === result.pushed.profile ? 0 : before.dirtyProfile;
  let stamp = before.stamp;

  // A change made here and still waiting to go up always beats what came down.
  const expenses = new Map(state.expenses.map((e) => [e.id, e]));
  let expensesChanged = false;
  for (const pulled of result.pulled.expenses) {
    if (pulled.id in dirtyExpenses || pulled.id in deletedExpenses) continue;
    const mine = expenses.get(pulled.id);
    if (mine && sameExpense(mine, pulled)) continue;
    expenses.set(pulled.id, pulled);
    expensesChanged = true;
  }
  for (const id of result.pulled.removedExpenseIds) {
    if (!(id in dirtyExpenses) && expenses.delete(id)) expensesChanged = true;
  }

  const messages = new Map(state.messages.map((m) => [m.id, m]));
  let messagesChanged = false;
  for (const pulled of result.pulled.messages) {
    if (pulled.id in dirtyMessages) continue;
    const mine = messages.get(pulled.id);
    if (mine && JSON.stringify(mine) === JSON.stringify(pulled)) continue;
    messages.set(pulled.id, pulled);
    messagesChanged = true;
  }
  for (const id of result.pulled.removedMessageIds) {
    if (!(id in dirtyMessages) && messages.delete(id)) messagesChanged = true;
  }

  let { settings, learned } = state;
  const profile = result.pulled.profile;
  if (profile && dirtyProfile === 0) {
    settings = { ...settings, ...profile.settings };
    if (profile.first) {
      // First sync on this device: keep what both sides have learned, and send
      // the account anything only this device knew.
      const onlyHere = Object.keys(state.learned).some((key) => !(key in profile.learned));
      learned = { ...state.learned, ...profile.learned };
      if (onlyHere) dirtyProfile = stamp += 1;
    } else {
      learned = profile.learned;
    }
  }

  return {
    ...state,
    expenses: expensesChanged ? [...expenses.values()] : state.expenses,
    messages: messagesChanged ? sortMessages([...messages.values()]).slice(-MAX_MESSAGES) : state.messages,
    settings,
    learned,
    sync: {
      ...before,
      stamp,
      dirtyExpenses,
      deletedExpenses,
      dirtyMessages,
      dirtyProfile,
      cursors: result.cursors,
      lastSyncedAt: at,
    },
  };
}

export function reducer(state: AppData, action: Action): AppData {
  switch (action.type) {
    case 'message': {
      const { messages, ids } = append(state, [action.message]);
      return { ...state, messages, sync: touch(state.sync, { messages: ids }) };
    }
    case 'retryUsed':
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id && m.role === 'app' && m.kind === 'text' ? { ...m, retryAsExpense: undefined } : m,
        ),
        sync: touch(state.sync, { messages: [action.id] }),
      };
    case 'log': {
      const { messages, ids } = append(state, [action.message]);
      return {
        ...state,
        expenses: [...state.expenses, ...action.expenses],
        messages,
        sync: touch(state.sync, { expenses: action.expenses.map((e) => e.id), messages: ids }),
      };
    }
    case 'updateExpense': {
      const before = state.expenses.find((e) => e.id === action.expense.id);
      if (!before) return state;
      // Changing a category teaches the parser where that note belongs.
      const taught = before.category !== action.expense.category;
      const learned = taught
        ? { ...state.learned, [learnedKey(action.expense.note)]: action.expense.category }
        : state.learned;
      return {
        ...state,
        learned,
        expenses: state.expenses.map((e) => (e.id === action.expense.id ? action.expense : e)),
        sync: touch(state.sync, { expenses: [action.expense.id], profile: taught }),
      };
    }
    case 'deleteExpenses': {
      const ids = new Set(action.ids);
      const removed = state.expenses.filter((e) => ids.has(e.id)).map((e) => e.id);
      const { messages, ids: messageIds } = action.message ? append(state, [action.message]) : { messages: state.messages, ids: [] };
      return {
        ...state,
        expenses: state.expenses.filter((e) => !ids.has(e.id)),
        messages,
        sync: touch(state.sync, { deletedExpenses: removed, messages: messageIds }),
      };
    }
    case 'settings': {
      const settings = { ...state.settings, ...action.patch };
      // Only some settings travel between devices; the theme, voice language and API key stay here.
      const synced = SYNCED_KEYS.some((key) => settings[key] !== state.settings[key]);
      return { ...state, settings, sync: touch(state.sync, { profile: synced }) };
    }
    case 'reportMarks': {
      // Only periods not yet marked are posted, so a repeated dispatch adds nothing.
      const fresh = action.messages.filter(
        (m) => m.role === 'app' && m.kind === 'report' && state.reportMarks[m.periodType] !== m.start,
      );
      const { messages, ids } = append(state, fresh);
      return { ...state, reportMarks: action.marks, messages, sync: touch(state.sync, { messages: ids }) };
    }
    case 'replace': {
      const restored: AppData = { ...action.data, sync: emptySync() };
      return state.sync.userId === null ? restored : linkTo(restored, state.sync.userId, true);
    }
    case 'clear': {
      const kept = action.unlink
        ? emptySync()
        : { ...state.sync, dirtyExpenses: {}, deletedExpenses: {}, dirtyMessages: {}, dirtyProfile: 0 };
      return { ...emptyData(), settings: state.settings, sync: kept };
    }
    case 'syncLinked':
      return state.sync.userId === null ? linkTo(state, action.userId, false) : state;
    case 'syncApplied':
      return applySync(state, action.result, action.at);
  }
}

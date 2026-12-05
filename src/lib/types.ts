export type CategoryId =
  | 'food'
  | 'groceries'
  | 'transport'
  | 'shopping'
  | 'home'
  | 'health'
  | 'fun'
  | 'travel'
  | 'other';

export type PaymentMethod = 'cash' | 'upi' | 'card' | 'bank' | 'wallet';

export type PeriodType = 'week' | 'month';

/** 0 = Sunday, 1 = Monday. */
export type WeekStart = 0 | 1;

export interface Expense {
  id: string;
  amount: number;
  note: string;
  category: CategoryId;
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  createdAt: number;
  method?: PaymentMethod;
}

interface MessageBase {
  id: string;
  at: number;
}

export interface UserMessage extends MessageBase {
  role: 'user';
  text: string;
  viaVoice?: boolean;
  /** How many screenshots were sent with this message, when it is a cart upload. */
  screenshots?: number;
  /** True when it is a bank or card statement sent to catch up. */
  statement?: boolean;
}

/** Rows of expenses: freshly logged ones, or the answer to "biggest expenses". */
export interface EntriesMessage extends MessageBase {
  role: 'app';
  kind: 'entries';
  expenseIds: string[];
  /** Shown above the rows, e.g. "Biggest this month". Logged entries have none. */
  title?: string;
  logged: boolean;
  via?: 'device' | 'claude' | 'gemini';
  notice?: string;
}

export interface TextMessage extends MessageBase {
  role: 'app';
  kind: 'text';
  text: string;
  amount?: number;
  /** Original text of a message that looked like income, so it can be logged anyway. */
  retryAsExpense?: string;
}

export interface ReportMessage extends MessageBase {
  role: 'app';
  kind: 'report';
  periodType: PeriodType;
  start: string;
  /** True when the app posted it on its own because the period closed. */
  auto?: boolean;
}

export type AppMessage = EntriesMessage | TextMessage | ReportMessage;
export type ChatMessage = UserMessage | AppMessage;

export type ClaudeModel = 'claude-opus-5-5' | 'claude-haiku-5-5';

export interface Settings {
  currency: string;
  weekStart: WeekStart;
  monthlyBudget: number | null;
  voiceLang: string;
  theme: 'system' | 'light' | 'dark';
  apiKey: string;
  model: ClaudeModel;
  /** Google Gemini API key, used only to read screenshots and statements. Stays on this device. */
  geminiKey: string;
}

/** The settings that follow the user to every device. The rest stay on the device. */
export type SyncedSettings = Pick<Settings, 'currency' | 'weekStart' | 'monthlyBudget'>;

/**
 * Bookkeeping for syncing this device's copy with the database.
 * Nothing is tracked until the book is linked to an account (userId is set).
 */
export interface SyncState {
  /** The account this device's book belongs to, once it has been linked. */
  userId: string | null;
  /** Counter for local changes; each change gets the next value as its stamp. */
  stamp: number;
  /** Expense id -> stamp of its latest change not yet uploaded. */
  dirtyExpenses: Record<string, number>;
  /** Expenses deleted here that the database has not been told about. */
  deletedExpenses: Record<string, number>;
  /** Message id -> stamp of its latest change not yet uploaded. */
  dirtyMessages: Record<string, number>;
  /** Stamp of the latest settings change not yet uploaded; 0 when there is none. */
  dirtyProfile: number;
  /** updated_at of the newest row downloaded from each table. */
  cursors: { expenses: string | null; messages: string | null; profile: string | null };
  lastSyncedAt: number | null;
}

export interface AppData {
  version: 1;
  expenses: Expense[];
  messages: ChatMessage[];
  settings: Settings;
  /** Notes the user re-categorised, so the same note lands there next time. */
  learned: Record<string, CategoryId>;
  /** Start dates of the last periods a report was auto-posted for. */
  reportMarks: { week?: string; month?: string };
  sync: SyncState;
}

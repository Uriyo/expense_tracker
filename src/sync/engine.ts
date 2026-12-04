import type { AppData, CategoryId, ChatMessage, Expense, SyncedSettings } from '../lib/types';
import {
  cleanLearned,
  cleanSyncedSettings,
  expenseToRow,
  laterOf,
  messageToRow,
  rowToExpense,
  rowToMessage,
  type Remote,
} from './remote';

/** How many chat messages a device keeps, and so how many it asks for on first sync. */
export const MAX_MESSAGES = 400;

/**
 * Rows are re-read from slightly before the cursor. A write that began before
 * another device's read but finished after it would otherwise be missed, and
 * reading a row twice costs nothing.
 */
const OVERLAP_MS = 2_000;

export interface SyncResult {
  /** What was uploaded, with the stamp each item had when it was read. */
  pushed: {
    expenses: Record<string, number>;
    deletedExpenses: Record<string, number>;
    messages: Record<string, number>;
    profile: number;
  };
  pulled: {
    expenses: Expense[];
    removedExpenseIds: string[];
    messages: ChatMessage[];
    removedMessageIds: string[];
    profile: { settings: Partial<SyncedSettings>; learned: Record<string, CategoryId>; first: boolean } | null;
  };
  cursors: AppData['sync']['cursors'];
}

function overlap(cursor: string | null): string | null {
  return cursor === null ? null : new Date(Date.parse(cursor) - OVERLAP_MS).toISOString();
}

export function syncedSettingsOf(data: AppData): SyncedSettings {
  const { currency, weekStart, monthlyBudget } = data.settings;
  return { currency, weekStart, monthlyBudget };
}

/** Number of local changes the database has not received yet. */
export function pendingCount(sync: AppData['sync']): number {
  return (
    Object.keys(sync.dirtyExpenses).length +
    Object.keys(sync.deletedExpenses).length +
    Object.keys(sync.dirtyMessages).length +
    (sync.dirtyProfile > 0 ? 1 : 0)
  );
}

/**
 * One round of sync: upload local changes, then download everything newer than
 * the last round. It reads a snapshot and returns what happened; applying the
 * result to the live state is the reducer's job, because the user may have
 * changed something while this was in flight.
 *
 * Conflicts resolve as last upload wins: a change made here and not yet
 * uploaded is sent first and overwrites what the database had.
 */
export interface SyncOptions {
  /**
   * Also compare this device's expenses with the ids the database still has,
   * and drop the ones removed there outright. Costs one more (id-only) read,
   * so it is done on the regular check-ins rather than after every change.
   */
  checkRemoved?: boolean;
}

export async function runSync(data: AppData, remote: Remote, options: SyncOptions = {}): Promise<SyncResult> {
  const { sync } = data;

  // ---- Upload ----
  const dirtyExpenses = { ...sync.dirtyExpenses };
  const expenseRows = data.expenses.filter((e) => e.id in dirtyExpenses).map(expenseToRow);
  if (expenseRows.length > 0) await remote.upsertExpenses(expenseRows);

  const deletedExpenses = { ...sync.deletedExpenses };
  const deletedIds = Object.keys(deletedExpenses);
  if (deletedIds.length > 0) await remote.deleteExpenses(deletedIds);

  const dirtyMessages = { ...sync.dirtyMessages };
  const messageRows = data.messages.filter((m) => m.id in dirtyMessages).map(messageToRow);
  if (messageRows.length > 0) await remote.upsertMessages(messageRows);

  // ---- Settings: one row, so decide which side is newer ----
  let profileCursor = sync.cursors.profile;
  let pushedProfile = 0;
  let pulledProfile: SyncResult['pulled']['profile'] = null;
  const remoteProfile = await remote.pullProfile();
  if (sync.dirtyProfile > 0 || remoteProfile === null) {
    // Changed here since the last sync, or the account has no settings yet.
    profileCursor = await remote.pushProfile({ settings: syncedSettingsOf(data), learned: data.learned });
    pushedProfile = sync.dirtyProfile;
  } else if (remoteProfile.updated_at !== sync.cursors.profile) {
    pulledProfile = {
      settings: cleanSyncedSettings(remoteProfile.settings),
      learned: cleanLearned(remoteProfile.learned),
      first: sync.cursors.profile === null,
    };
    profileCursor = remoteProfile.updated_at;
  }

  // ---- Download ----
  const expenses: Expense[] = [];
  const removedExpenseIds: string[] = [];
  let expenseCursor = sync.cursors.expenses;
  for (const row of await remote.pullExpenses(overlap(sync.cursors.expenses))) {
    expenseCursor = laterOf(expenseCursor, row.updated_at);
    if (row.deleted_at !== null) {
      removedExpenseIds.push(row.id);
      continue;
    }
    const expense = rowToExpense(row);
    if (expense) expenses.push(expense);
  }

  if (options.checkRemoved) {
    // Runs after the upload, so everything this device had waiting is there by now.
    const live = new Set(await remote.listExpenseIds());
    for (const expense of data.expenses) {
      if (!live.has(expense.id) && !(expense.id in dirtyExpenses)) removedExpenseIds.push(expense.id);
    }
  }

  const messages: ChatMessage[] = [];
  const removedMessageIds: string[] = [];
  let messageCursor = sync.cursors.messages;
  for (const row of await remote.pullMessages(overlap(sync.cursors.messages), MAX_MESSAGES)) {
    messageCursor = laterOf(messageCursor, row.updated_at);
    if (row.deleted_at !== null) {
      removedMessageIds.push(row.id);
      continue;
    }
    const message = rowToMessage(row);
    if (message) messages.push(message);
  }

  return {
    pushed: { expenses: dirtyExpenses, deletedExpenses, messages: dirtyMessages, profile: pushedProfile },
    pulled: { expenses, removedExpenseIds, messages, removedMessageIds, profile: pulledProfile },
    cursors: { expenses: expenseCursor, messages: messageCursor, profile: profileCursor },
  };
}

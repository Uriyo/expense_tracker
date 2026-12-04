import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExpenseRow, MessageRow, ProfileRow, Remote } from './remote';

const WRITE_CHUNK = 500;
const READ_PAGE = 1000;

const EXPENSE_COLUMNS = 'id,amount,note,category,date,method,created_at,updated_at,deleted_at';
const MESSAGE_COLUMNS = 'id,at,body,updated_at,deleted_at';

export class RemoteError extends Error {
  constructor(
    message: string,
    /** Postgres or PostgREST error code, when there is one. */
    readonly code?: string,
  ) {
    super(message);
  }
}

function check(error: { message: string; code?: string } | null): void {
  if (error) throw new RemoteError(error.message, error.code);
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * The sync engine's view of the database, backed by Supabase. Every query is
 * scoped to the signed-in user; row level security enforces the same thing on
 * the server, so this filter is for clarity and index use, not for safety.
 */
export function createSupabaseRemote(client: SupabaseClient, userId: string): Remote {
  /** Reads every matching row, a page at a time, oldest change first. */
  async function readAll<Row>(table: string, columns: string, since: string | null): Promise<Row[]> {
    const rows: Row[] = [];
    for (let from = 0; ; from += READ_PAGE) {
      let query = client.from(table).select(columns).eq('user_id', userId);
      if (since !== null) query = query.gt('updated_at', since);
      const { data, error } = await query
        .order('updated_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + READ_PAGE - 1);
      check(error);
      const page = (data ?? []) as Row[];
      rows.push(...page);
      if (page.length < READ_PAGE) return rows;
    }
  }

  return {
    async upsertExpenses(rows) {
      for (const chunk of chunks(rows, WRITE_CHUNK)) {
        const { error } = await client
          .from('expenses')
          .upsert(chunk.map((row) => ({ ...row, user_id: userId })), { onConflict: 'user_id,id' });
        check(error);
      }
    },

    async deleteExpenses(ids) {
      for (const chunk of chunks(ids, 200)) {
        const { error } = await client
          .from('expenses')
          .update({ deleted_at: new Date().toISOString() })
          .eq('user_id', userId)
          .in('id', chunk);
        check(error);
      }
    },

    pullExpenses(since) {
      return readAll<ExpenseRow>('expenses', EXPENSE_COLUMNS, since);
    },

    async listExpenseIds() {
      const ids: string[] = [];
      for (let from = 0; ; from += READ_PAGE) {
        const { data, error } = await client
          .from('expenses')
          .select('id')
          .eq('user_id', userId)
          .is('deleted_at', null)
          .order('id', { ascending: true })
          .range(from, from + READ_PAGE - 1);
        check(error);
        const page = (data ?? []) as { id: string }[];
        for (const row of page) ids.push(row.id);
        if (page.length < READ_PAGE) return ids;
      }
    },

    async upsertMessages(rows) {
      for (const chunk of chunks(rows, WRITE_CHUNK)) {
        const { error } = await client
          .from('messages')
          .upsert(chunk.map((row) => ({ ...row, user_id: userId })), { onConflict: 'user_id,id' });
        check(error);
      }
    },

    async pullMessages(since, limit) {
      if (since !== null) return readAll<MessageRow>('messages', MESSAGE_COLUMNS, since);
      // First sync on a device: only the recent end of the thread is wanted.
      const { data, error } = await client
        .from('messages')
        .select(MESSAGE_COLUMNS)
        .eq('user_id', userId)
        .is('deleted_at', null)
        .order('at', { ascending: false })
        .limit(limit);
      check(error);
      return (data ?? []) as MessageRow[];
    },

    async pullProfile() {
      const { data, error } = await client
        .from('profiles')
        .select('settings,learned,updated_at')
        .eq('user_id', userId)
        .maybeSingle();
      check(error);
      return (data as ProfileRow | null) ?? null;
    },

    async pushProfile(profile) {
      const { data, error } = await client
        .from('profiles')
        .upsert({ ...profile, user_id: userId }, { onConflict: 'user_id' })
        .select('updated_at')
        .single();
      check(error);
      return (data as { updated_at: string }).updated_at;
    },

    async eraseAll() {
      const deleted_at = new Date().toISOString();
      for (const table of ['expenses', 'messages']) {
        const { error } = await client.from(table).update({ deleted_at }).eq('user_id', userId).is('deleted_at', null);
        check(error);
      }
    },
  };
}

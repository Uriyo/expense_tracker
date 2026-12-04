/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Runs the real migration files in an in-process Postgres and checks the rules
 * the app relies on: who can see what, soft deletes, and the server-set clock.
 * The `auth` schema and the two roles are stand-ins for what Supabase provides.
 */

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url));
const ALICE = '11111111-1111-1111-1111-111111111111';
const BOB = '22222222-2222-2222-2222-222222222222';

const SUPABASE_STAND_IN = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (
    instance_id uuid, id uuid primary key, aud text, role text, email text, encrypted_password text,
    email_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb,
    created_at timestamptz, updated_at timestamptz, confirmation_token text, recovery_token text,
    email_change text, email_change_token_new text, email_change_token_current text,
    phone_change text, phone_change_token text, reauthentication_token text
  );
  create table auth.identities (
    id uuid primary key default gen_random_uuid(), provider_id text not null,
    user_id uuid not null references auth.users (id) on delete cascade, identity_data jsonb not null,
    provider text not null, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz
  );
  -- pgcrypto's bcrypt, which Supabase keeps in the extensions schema.
  create schema extensions;
  create function extensions.gen_salt(text) returns text language sql as $$ select 'salt' $$;
  create function extensions.crypt(text, text) returns text language sql as $$ select 'bcrypt:' || $1 $$;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant usage on schema public to anon, authenticated;
  -- A hosted project hands both roles every right on anything new in public.
  -- Leaving this out once hid a real hole: the owner could hard-delete rows.
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
  insert into auth.users (id) values ('${ALICE}'), ('${BOB}');
`;

let db: PGlite;

/** A database with the stand-ins and every migration applied. */
async function migrated(seedUsers: boolean): Promise<PGlite> {
  const fresh = new PGlite();
  await fresh.exec(seedUsers ? SUPABASE_STAND_IN : SUPABASE_STAND_IN.replace(/insert into auth\.users[^;]*;/, ''));
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await fresh.exec(readFileSync(MIGRATIONS + file, 'utf8'));
  }
  return fresh;
}

/** Runs statements the way a signed-in (or anonymous) request reaches the database. */
async function as<T = Record<string, unknown>>(user: string | null, sql: string, params: unknown[] = [], on: PGlite = db): Promise<T[]> {
  const db = on;
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user ?? '']);
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}

// The statement supabase-js `upsert(..., { onConflict: 'user_id,id' })` turns into.
const UPSERT = `
  insert into public.expenses (user_id, id, amount, note, category, date, method, created_at, deleted_at)
  values ($1, $2, $3, $4, 'food', '2026-12-04', null, '2026-12-04T05:00:00Z', null)
  on conflict (user_id, id) do update set
    amount = excluded.amount, note = excluded.note, category = excluded.category, date = excluded.date,
    method = excluded.method, created_at = excluded.created_at, deleted_at = excluded.deleted_at
  returning updated_at`;

beforeAll(async () => {
  db = await migrated(true);
}, 60_000);

describe('the migration', () => {
  it('creates the three tables with row level security on', async () => {
    const { rows } = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname`,
    );
    expect(rows).toEqual([
      { relname: 'expenses', relrowsecurity: true },
      { relname: 'messages', relrowsecurity: true },
      { relname: 'profiles', relrowsecurity: true },
    ]);
  });
});

describe('row level security', () => {
  it('lets a user write and read their own expenses', async () => {
    await as(ALICE, UPSERT, [ALICE, 'e1', 150, 'Coffee']);
    const rows = await as(ALICE, `select id, amount::float8 as amount, note from public.expenses`);
    expect(rows).toEqual([{ id: 'e1', amount: 150, note: 'Coffee' }]);
  });

  it('hides them from every other user', async () => {
    expect(await as(BOB, `select * from public.expenses`)).toEqual([]);
    expect(await as(BOB, `update public.expenses set amount = 1 returning id`)).toEqual([]);
  });

  it('refuses a row written in someone else’s name', async () => {
    await expect(as(BOB, UPSERT, [ALICE, 'e-forged', 5, 'Forged'])).rejects.toThrow(/row-level security/);
  });

  it('keeps two users’ rows apart even when they pick the same id', async () => {
    await as(BOB, UPSERT, [BOB, 'e1', 999, 'Bob’s own e1']);
    expect(await as(ALICE, `select note from public.expenses where id = 'e1'`)).toEqual([{ note: 'Coffee' }]);
    expect(await as(BOB, `select note from public.expenses where id = 'e1'`)).toEqual([{ note: 'Bob’s own e1' }]);
  });

  it('fills in the owner when the app leaves it out', async () => {
    await as(
      ALICE,
      `insert into public.expenses (id, amount, note, category, date, created_at) values ('e-default', 20, 'Chai', 'food', '2026-12-04', now())`,
    );
    const [row] = await as<{ user_id: string }>(ALICE, `select user_id from public.expenses where id = 'e-default'`);
    expect(row.user_id).toBe(ALICE);
  });

  it('gives a visitor who is not signed in nothing at all', async () => {
    await expect(as(null, `select * from public.expenses`)).rejects.toThrow(/permission denied/);
    await expect(as(null, `select * from public.messages`)).rejects.toThrow(/permission denied/);
    await expect(as(null, `select * from public.profiles`)).rejects.toThrow(/permission denied/);
  });

  it('does not allow hard deletes', async () => {
    for (const table of ['expenses', 'messages', 'profiles']) {
      await expect(as(ALICE, `delete from public.${table}`)).rejects.toThrow(/permission denied/);
      await expect(as(ALICE, `truncate public.${table}`)).rejects.toThrow(/permission denied/);
    }
  });

  it('grants signed-in users read, insert and update, and nothing else', async () => {
    const { rows } = await db.query<{ grantee: string; table_name: string; rights: string }>(
      `select grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) as rights
         from information_schema.role_table_grants
        where table_schema = 'public' and grantee in ('anon', 'authenticated')
        group by grantee, table_name order by table_name`,
    );
    expect(rows).toEqual([
      { grantee: 'authenticated', table_name: 'expenses', rights: 'INSERT,SELECT,UPDATE' },
      { grantee: 'authenticated', table_name: 'messages', rights: 'INSERT,SELECT,UPDATE' },
      { grantee: 'authenticated', table_name: 'profiles', rights: 'INSERT,SELECT,UPDATE' },
    ]);
  });

  it('has no policy that would let a row be deleted', async () => {
    const { rows } = await db.query<{ cmd: string }>(`select distinct cmd from pg_policies where schemaname = 'public' order by cmd`);
    expect(rows.map((r) => r.cmd)).toEqual(['INSERT', 'SELECT', 'UPDATE']);
  });

  it('can be applied twice without harm', async () => {
    const again = readFileSync(MIGRATIONS + '20261204010000_daybook_no_hard_deletes.sql', 'utf8');
    await expect(db.exec(again)).resolves.toBeDefined();
    expect(await as(ALICE, `select note from public.expenses where id = 'e1'`)).toEqual([{ note: 'Coffee' }]);
  });

  it('covers messages and profiles the same way', async () => {
    await as(ALICE, `insert into public.messages (user_id, id, at, body) values ($1, 'm1', now(), '{"id":"m1"}')`, [ALICE]);
    await as(ALICE, `insert into public.profiles (user_id, settings) values ($1, '{"currency":"INR"}')`, [ALICE]);
    expect(await as(BOB, `select * from public.messages`)).toEqual([]);
    expect(await as(BOB, `select * from public.profiles`)).toEqual([]);
    await expect(
      as(BOB, `insert into public.profiles (user_id, settings) values ($1, '{}')`, [ALICE]),
    ).rejects.toThrow(/row-level security|duplicate key/);
  });
});

describe('syncing rules', () => {
  it('sets updated_at itself and ignores what a device sends', async () => {
    const [row] = await as<{ updated_at: Date }>(
      ALICE,
      `insert into public.expenses (user_id, id, amount, note, category, date, created_at, updated_at)
       values ($1, 'e-clock', 10, 'Tea', 'food', '2026-12-04', now(), '1999-01-01T00:00:00Z') returning updated_at`,
      [ALICE],
    );
    expect(new Date(row.updated_at).getFullYear()).toBeGreaterThan(2000);
  });

  it('moves updated_at forward on every change, so other devices see it', async () => {
    const [first] = await as<{ updated_at: Date }>(ALICE, UPSERT, [ALICE, 'e-moving', 100, 'Lunch']);
    const [second] = await as<{ updated_at: Date }>(ALICE, UPSERT, [ALICE, 'e-moving', 120, 'Lunch']);
    expect(new Date(second.updated_at).getTime()).toBeGreaterThan(new Date(first.updated_at).getTime());

    const since = new Date(first.updated_at).toISOString();
    const changed = await as(ALICE, `select id from public.expenses where updated_at > $1 order by updated_at, id`, [since]);
    expect(changed).toEqual([{ id: 'e-moving' }]);
  });

  it('keeps a soft-deleted row so the delete can be synced, and an upsert brings it back', async () => {
    await as(ALICE, UPSERT, [ALICE, 'e-gone', 50, 'Snack']);
    // What supabase-js `.update({ deleted_at }).in('id', [...])` sends.
    await as(ALICE, `update public.expenses set deleted_at = now() where user_id = $1 and id = any($2)`, [ALICE, ['e-gone']]);
    const [gone] = await as<{ deleted_at: Date | null }>(ALICE, `select deleted_at from public.expenses where id = 'e-gone'`);
    expect(gone.deleted_at).not.toBeNull();

    await as(ALICE, UPSERT, [ALICE, 'e-gone', 55, 'Snack']);
    const [back] = await as<{ deleted_at: Date | null; amount: number }>(
      ALICE,
      `select deleted_at, amount::float8 as amount from public.expenses where id = 'e-gone'`,
    );
    expect(back).toEqual({ deleted_at: null, amount: 55 });
  });

  it('rejects an amount that is not above zero', async () => {
    await expect(as(ALICE, UPSERT, [ALICE, 'e-bad', 0, 'Nothing'])).rejects.toThrow(/check constraint/);
  });

  it('removes a user’s rows when their account is deleted', async () => {
    await db.exec(`delete from auth.users where id = '${BOB}'`);
    const { rows } = await db.query(`select 1 from public.expenses where user_id = '${BOB}'`);
    expect(rows).toEqual([]);
  });
});

describe('passcode set-up', () => {
  let empty: PGlite;
  beforeAll(async () => {
    empty = await migrated(false);
  }, 60_000);

  const isSetUp = async (on: PGlite) =>
    (await as<{ ok: boolean }>(null, `select public.daybook_is_set_up() as ok`, [], on))[0].ok;

  it('starts out not set up', async () => {
    expect(await isSetUp(empty)).toBe(false);
  });

  it('refuses a passcode shorter than 6 characters', async () => {
    await expect(as(null, `select public.daybook_set_up('12345')`, [], empty)).rejects.toThrow(/6 to 72/);
    expect(await isSetUp(empty)).toBe(false);
  });

  it('makes the one owner account from a visitor who is not signed in', async () => {
    await as(null, `select public.daybook_set_up('482913')`, [], empty);
    expect(await isSetUp(empty)).toBe(true);
    const { rows } = await empty.query<{ email: string; encrypted_password: string; confirmed: boolean; tokens: string }>(
      `select u.email, u.encrypted_password, u.email_confirmed_at is not null as confirmed,
              concat_ws(',', u.confirmation_token, u.recovery_token, u.email_change_token_new) as tokens
         from auth.users u join auth.identities i on i.user_id = u.id and i.provider = 'email'`,
    );
    expect(rows).toEqual([{ email: 'owner@daybook.invalid', encrypted_password: 'bcrypt:482913', confirmed: true, tokens: ',,' }]);
  });

  it('cannot be used again once a passcode is set', async () => {
    await expect(as(null, `select public.daybook_set_up('999999')`, [], empty)).rejects.toThrow(/already set up/);
    const { rows } = await empty.query(`select 1 from auth.users`);
    expect(rows).toHaveLength(1);
  });

  it('refuses when the project already has other accounts', async () => {
    await expect(as(null, `select public.daybook_set_up('482913')`)).rejects.toThrow(/already set up/);
    expect(await isSetUp(db)).toBe(false);
  });

  it('keeps the helper that names the account private', async () => {
    await expect(as(null, `select public.daybook_owner_email()`, [], empty)).rejects.toThrow(/permission denied/);
  });
});

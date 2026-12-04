import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../state/store';
import { pendingCount, runSync } from './engine';
import { RemoteError, createSupabaseRemote } from './supabaseRemote';

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY)?.trim();
/** Null when the build was made without a Supabase project; the app then stays local-only. */
const config = url && key ? { url, key } : null;

/** Wait this long after the last change before uploading, so a burst goes up together. */
const AFTER_CHANGE_MS = 1_500;
const AFTER_FAILURE_MS = 30_000;
/** How often an open app checks for changes made on other devices. */
const POLL_MS = 60_000;

/**
 * Daybook has one owner, who unlocks it with a passcode. The passcode is the
 * password of this one account (see supabase/migrations/*_daybook_passcode.sql);
 * the address is never shown and no mail is ever sent to it.
 */
const OWNER_EMAIL = 'owner@daybook.invalid';
export const MIN_PASSCODE = 6;

export type SyncStatus =
  | 'off' // this build has no database configured
  | 'starting' // restoring the saved session
  | 'signed-out' // this device has not been unlocked with the passcode
  | 'blocked' // unlocked, but the book on this device belongs to a different account
  | 'syncing'
  | 'synced'
  | 'pending' // changes waiting, nothing wrong
  | 'offline'
  | 'error';

export type AuthOutcome = { ok: true } | { ok: false; message: string };

export interface Sync {
  status: SyncStatus;
  /** Whether a passcode has been chosen yet; null until known (or while offline). */
  passcodeSet: boolean | null;
  /** Local changes the database has not received yet. */
  pending: number;
  lastSyncedAt: number | null;
  /** Why the last sync failed, in words for the person using the app. */
  problem: string | null;
  /** Connects this device; it stays connected until it is forgotten. */
  unlock(passcode: string): Promise<AuthOutcome>;
  /** The very first time: chooses the passcode, then unlocks this device. */
  choosePasscode(passcode: string): Promise<AuthOutcome>;
  changePasscode(passcode: string): Promise<AuthOutcome>;
  /** Disconnects this device. The book stays on it; syncing stops. */
  forgetDevice(): Promise<void>;
  syncNow(): void;
  /**
   * Erases the book. Signed in, that means the account's copy too, on every
   * device; otherwise only this device's copy. Returns a message if it failed.
   */
  eraseEverything(): Promise<string | null>;
}

const SyncContext = createContext<Sync | null>(null);

const AUTH_MESSAGES: Record<string, string> = {
  invalid_credentials: 'That passcode is not right.',
  weak_password: `Choose a passcode of at least ${MIN_PASSCODE} characters.`,
  same_password: 'That is already your passcode.',
  validation_failed: 'Enter the passcode.',
  over_request_rate_limit: 'Too many tries. Wait a few minutes and try again.',
  reauthentication_needed: 'Forget this device, unlock it again, then change the passcode.',
};

function looksOffline(message: string): boolean {
  return !navigator.onLine || /failed to fetch|networkerror|load failed|network request failed/i.test(message);
}

function authMessage(error: { message: string; code?: string | undefined; status?: number | undefined }): string {
  if (error.code && AUTH_MESSAGES[error.code]) return AUTH_MESSAGES[error.code];
  if (!error.status || looksOffline(error.message)) return 'Could not reach the server. Check the connection and try again.';
  return error.message;
}

interface Problem {
  message: string;
  offline: boolean;
}

function syncProblem(error: unknown): Problem {
  const message = error instanceof Error ? error.message : String(error);
  const code = error instanceof RemoteError ? error.code : undefined;
  if (looksOffline(message)) {
    return { offline: true, message: 'No connection. Changes are kept on this device and sync when it is back.' };
  }
  if (code === '42P01' || code === 'PGRST205') {
    return { offline: false, message: 'The database has no Daybook tables yet. Run the migration in supabase/migrations (the README has the steps).' };
  }
  if (code === 'PGRST301' || code === 'PGRST303' || /jwt/i.test(message)) {
    return { offline: false, message: 'This device needs the passcode again. Forget this device, then unlock it.' };
  }
  if (code === '42501') {
    return { offline: false, message: 'The database refused the request. Check that the migration ran completely.' };
  }
  return { offline: false, message: `Sync failed: ${message}` };
}

export function SyncProvider({ children }: { children: ReactNode }) {
  const { data, dispatch } = useStore();
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [restored, setRestored] = useState(false);
  const [passcodeSet, setPasscodeSet] = useState<boolean | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  // The Supabase client is loaded on demand: a build with no project never pays for it.
  useEffect(() => {
    if (!config) return;
    let cancelled = false;
    let unsubscribe = () => {};
    void import('@supabase/supabase-js').then(({ createClient }) => {
      if (cancelled) return;
      const created = createClient(config.url, config.key);
      setClient(created);
      // Fires once straight away with the saved session (or none), then on every change.
      const { data: listener } = created.auth.onAuthStateChange((_event, next) => {
        setSession(next);
        setRestored(true);
      });
      unsubscribe = () => listener.subscription.unsubscribe();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const userId = session?.user.id ?? null;
  const linkedTo = data.sync.userId;
  const blocked = userId !== null && linkedTo !== null && linkedTo !== userId;
  const ready = client !== null && userId !== null && linkedTo === userId;
  const pending = pendingCount(data.sync);

  // First sign-in on this device: the book that is already here joins the account.
  useEffect(() => {
    if (userId !== null && linkedTo === null) dispatch({ type: 'syncLinked', userId });
  }, [userId, linkedTo, dispatch]);

  const latest = useRef(data);
  latest.current = data;
  const running = useRef(false);

  /** `checkRemoved`: also notice expenses deleted outright in the database (see runSync). */
  const run = useCallback(async (checkRemoved = false) => {
    if (!client || !userId || running.current) return;
    if (latest.current.sync.userId !== userId) return;
    running.current = true;
    setSyncing(true);
    try {
      const result = await runSync(latest.current, createSupabaseRemote(client, userId), { checkRemoved });
      dispatch({ type: 'syncApplied', result, at: Date.now() });
      setProblem(null);
    } catch (error) {
      setProblem(syncProblem(error));
    } finally {
      running.current = false;
      setSyncing(false);
    }
  }, [client, userId, dispatch]);

  // As soon as the device is signed in and linked: fetch what other devices did.
  useEffect(() => {
    if (ready) void run(true);
  }, [ready, run]);

  // After local changes. `syncing` is a dependency so changes made during an
  // upload get their own round once it finishes; a failure waits longer.
  const failed = problem !== null;
  const stamp = data.sync.stamp;
  useEffect(() => {
    if (!ready || syncing || pending === 0) return;
    const timer = window.setTimeout(() => void run(), failed ? AFTER_FAILURE_MS : AFTER_CHANGE_MS);
    return () => window.clearTimeout(timer);
  }, [ready, syncing, pending, stamp, failed, run]);

  // While the app is open: when it comes back to the front, when the
  // connection returns, and on a slow timer.
  useEffect(() => {
    if (!ready) return;
    const whenVisible = () => {
      if (document.visibilityState === 'visible') void run(true);
    };
    const timer = window.setInterval(whenVisible, POLL_MS);
    document.addEventListener('visibilitychange', whenVisible);
    window.addEventListener('online', whenVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', whenVisible);
      window.removeEventListener('online', whenVisible);
    };
  }, [ready, run]);

  // While locked, find out whether a passcode exists yet, to ask to choose one or enter it.
  const signedOut = restored && userId === null;
  useEffect(() => {
    if (!client || !signedOut) return;
    let cancelled = false;
    const check = async () => {
      const { data: isSet, error } = await client.rpc('daybook_is_set_up');
      if (!cancelled && !error && typeof isSet === 'boolean') setPasscodeSet(isSet);
    };
    void check();
    window.addEventListener('online', check);
    return () => {
      cancelled = true;
      window.removeEventListener('online', check);
    };
  }, [client, signedOut]);

  const unlock = useCallback(
    async (passcode: string): Promise<AuthOutcome> => {
      if (!client) return { ok: false, message: 'Still starting. Try again in a moment.' };
      const { error } = await client.auth.signInWithPassword({ email: OWNER_EMAIL, password: passcode });
      return error ? { ok: false, message: authMessage(error) } : { ok: true };
    },
    [client],
  );

  const choosePasscode = useCallback(
    async (passcode: string): Promise<AuthOutcome> => {
      if (!client) return { ok: false, message: 'Still starting. Try again in a moment.' };
      if (passcode.length < MIN_PASSCODE) return { ok: false, message: AUTH_MESSAGES.weak_password };
      const { error } = await client.rpc('daybook_set_up', { passcode });
      if (error) {
        if (looksOffline(error.message)) return { ok: false, message: 'Could not reach the server. Check the connection and try again.' };
        // Set up from another device in the meantime: ask for that passcode instead.
        if (/already set up/i.test(error.message)) setPasscodeSet(true);
        return { ok: false, message: error.message };
      }
      setPasscodeSet(true);
      return unlock(passcode);
    },
    [client, unlock],
  );

  const changePasscode = useCallback(
    async (passcode: string): Promise<AuthOutcome> => {
      if (!client) return { ok: false, message: 'Still starting. Try again in a moment.' };
      if (passcode.length < MIN_PASSCODE) return { ok: false, message: AUTH_MESSAGES.weak_password };
      const { error } = await client.auth.updateUser({ password: passcode });
      return error ? { ok: false, message: authMessage(error) } : { ok: true };
    },
    [client],
  );

  const forgetDevice = useCallback(async () => {
    // Only this device's session: the others stay connected.
    await client?.auth.signOut({ scope: 'local' });
    setProblem(null);
  }, [client]);

  const eraseEverything = useCallback(async (): Promise<string | null> => {
    if (client && userId && latest.current.sync.userId === userId) {
      try {
        await createSupabaseRemote(client, userId).eraseAll();
      } catch (error) {
        return `Nothing was erased. ${syncProblem(error).message}`;
      }
      dispatch({ type: 'clear' });
      return null;
    }
    dispatch({ type: 'clear', unlink: true });
    return null;
  }, [client, userId, dispatch]);

  const status: SyncStatus = !config
    ? 'off'
    : !restored
      ? 'starting'
      : userId === null
        ? 'signed-out'
        : blocked
          ? 'blocked'
          : syncing
            ? 'syncing'
            : problem
              ? problem.offline
                ? 'offline'
                : 'error'
              : pending > 0
                ? 'pending'
                : 'synced';

  const value = useMemo<Sync>(
    () => ({
      status,
      passcodeSet,
      pending,
      lastSyncedAt: data.sync.lastSyncedAt,
      problem: problem?.message ?? null,
      unlock,
      choosePasscode,
      changePasscode,
      forgetDevice,
      syncNow: () => void run(true),
      eraseEverything,
    }),
    [status, passcodeSet, pending, data.sync.lastSyncedAt, problem, unlock, choosePasscode, changePasscode, forgetDevice, run, eraseEverything],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): Sync {
  const sync = useContext(SyncContext);
  if (!sync) throw new Error('useSync must be used inside SyncProvider');
  return sync;
}

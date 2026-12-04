import { useState, type FormEvent } from 'react';
import { useSync } from '../sync/SyncProvider';

function formatWhen(at: number): string {
  const when = new Date(at);
  const sameDay = when.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    ...(sameDay ? {} : { day: 'numeric', month: 'short' }),
  }).format(when);
}

function waiting(count: number): string {
  return count === 1 ? '1 change is waiting to sync.' : `${count} changes are waiting to sync.`;
}

/** The "Sync" group in Settings: sign in, see where things stand, sign out. */
export function SyncSettings() {
  const sync = useSync();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  if (sync.status === 'off') {
    return (
      <div className="settings-group">
        <h3>Sync</h3>
        <p>
          This build is not connected to a database, so the book lives on this device only. To back it up and use it on
          other devices, give the build your Supabase project’s URL and key and rebuild: in the <code>.env</code> file on
          a computer, or in the host’s environment variables for a deployed site. The README has the steps.
        </p>
      </div>
    );
  }

  const submit = async (action: 'in' | 'up', event?: FormEvent) => {
    event?.preventDefault();
    if (!email.trim() || !password) {
      setMessage({ text: 'Enter an email address and a password.', bad: true });
      return;
    }
    setBusy(true);
    setMessage(null);
    const outcome = action === 'in' ? await sync.signIn(email.trim(), password) : await sync.signUp(email.trim(), password);
    setBusy(false);
    if (!outcome.ok) setMessage({ text: outcome.message, bad: true });
    else if (outcome.confirmEmail) {
      setMessage({ text: `Account created. Open the confirmation link sent to ${email.trim()}, then sign in here.`, bad: false });
    } else {
      setPassword('');
    }
  };

  if (sync.status === 'starting' || sync.status === 'signed-out') {
    return (
      <div className="settings-group">
        <h3>Sync</h3>
        <p>
          Sign in to keep this book in your database. It is backed up there, and stays the same on every device you sign
          in on. What is already on this device is uploaded the first time.
        </p>
        <form onSubmit={(event) => void submit('in', event)}>
          <label className="field">
            <span>Email</span>
            <input
              className="input"
              type="email"
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {message && (
            <p className={message.bad ? 'field-error' : 'field-help'} role={message.bad ? 'alert' : 'status'}>
              {message.text}
            </p>
          )}
          <div className="actions" style={{ marginTop: 16 }}>
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? 'Working…' : 'Sign in'}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void submit('up')}>
              Create account
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (sync.status === 'blocked') {
    return (
      <div className="settings-group">
        <h3>Sync</h3>
        <p className="field-error" role="alert">
          You are signed in as {sync.email}, but the book on this device belongs to a different account, so nothing is
          being synced.
        </p>
        <p>
          Sign out and sign in with the account this book belongs to. To switch this device to {sync.email} instead, sign
          out, erase the book from this device under “Your data”, then sign in again.
        </p>
        <div className="stack">
          <button type="button" className="btn" onClick={() => void sync.signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const state =
    sync.status === 'syncing'
      ? 'Syncing…'
      : sync.status === 'synced'
        ? 'Everything is synced.'
        : sync.status === 'pending'
          ? waiting(sync.pending)
          : sync.problem;

  return (
    <div className="settings-group">
      <h3>Sync</h3>
      <p>Signed in as {sync.email}. This book is kept in your database and on this device.</p>
      <p className={sync.status === 'error' ? 'field-error' : undefined} role="status">
        {state}
        {(sync.status === 'offline' || sync.status === 'error') && sync.pending > 0 ? ` ${waiting(sync.pending)}` : ''}
        {sync.lastSyncedAt !== null ? ` Last synced ${formatWhen(sync.lastSyncedAt)}.` : ''}
      </p>
      <div className="actions" style={{ marginTop: 14 }}>
        <button type="button" className="btn" disabled={sync.status === 'syncing'} onClick={sync.syncNow}>
          Sync now
        </button>
        <button type="button" className="btn" onClick={() => void sync.signOut()}>
          Sign out
        </button>
      </div>
      <p className="field-help">Signing out leaves the book on this device; it stops syncing until you sign in again.</p>
    </div>
  );
}

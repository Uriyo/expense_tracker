import { useState } from 'react';
import { useSync } from '../sync/SyncProvider';
import { PasscodeForm } from './PasscodeForm';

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

/** The "Sync" group in Settings: unlock with the passcode, see where things stand, change or forget. */
export function SyncSettings() {
  const sync = useSync();
  const [changing, setChanging] = useState(false);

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

  if (sync.status === 'starting' || sync.status === 'signed-out') {
    const choose = sync.passcodeSet === false;
    return (
      <div className="settings-group">
        <h3>Sync</h3>
        <p>
          {choose
            ? 'Choose a passcode to keep your book in your database. You enter it once on each device, and the device stays connected after that.'
            : 'Enter your passcode to connect this device. It stays connected after that, and your book stays the same on every device.'}{' '}
          What is already on this device is uploaded the first time.
        </p>
        <PasscodeForm key={choose ? 'choose' : 'enter'} mode={choose ? 'choose' : 'enter'} />
      </div>
    );
  }

  if (sync.status === 'blocked') {
    return (
      <div className="settings-group">
        <h3>Sync</h3>
        <p className="field-error" role="alert">
          The book on this device was synced with a different database account, so nothing is being synced.
        </p>
        <p>
          To use this device with your passcode, forget this device, erase the book from it under “Your data” (save a
          backup first if you need it), then unlock it again.
        </p>
        <div className="stack">
          <button type="button" className="btn" onClick={() => void sync.forgetDevice()}>
            Forget this device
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
      <p>This device is connected. Your book is kept in your database and on this device.</p>
      <p className={sync.status === 'error' ? 'field-error' : undefined} role="status">
        {state}
        {(sync.status === 'offline' || sync.status === 'error') && sync.pending > 0 ? ` ${waiting(sync.pending)}` : ''}
        {sync.lastSyncedAt !== null ? ` Last synced ${formatWhen(sync.lastSyncedAt)}.` : ''}
      </p>
      <div className="actions" style={{ marginTop: 14 }}>
        <button type="button" className="btn" disabled={sync.status === 'syncing'} onClick={sync.syncNow}>
          Sync now
        </button>
        <button type="button" className="btn" aria-expanded={changing} onClick={() => setChanging(!changing)}>
          Change passcode
        </button>
      </div>
      {changing && <PasscodeForm mode="change" autoFocus />}
      <div className="stack">
        <button type="button" className="btn" onClick={() => void sync.forgetDevice()}>
          Forget this device
        </button>
      </div>
      <p className="field-help">Forgetting leaves the book on this device; it stops syncing until the passcode is entered again.</p>
    </div>
  );
}

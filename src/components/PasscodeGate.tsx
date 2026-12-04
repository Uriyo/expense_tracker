import { useState } from 'react';
import { useSync } from '../sync/SyncProvider';
import { PasscodeForm } from './PasscodeForm';

const SKIPPED = 'daybook.passcode-skipped';

function wasSkipped(): boolean {
  try {
    return localStorage.getItem(SKIPPED) === '1';
  } catch {
    return false;
  }
}

/**
 * The first time Daybook opens on a device, it asks for the passcode so the
 * device syncs from the start. Once entered, the device stays connected and
 * this never shows again. "Not now" keeps the book on this device only; the
 * passcode can still be entered later under Settings → Sync.
 */
export function PasscodeGate({ asked, onDismiss }: { asked: boolean; onDismiss(): void }) {
  const sync = useSync();
  const [skipped, setSkipped] = useState(wasSkipped);

  // Wait to know whether to ask to choose or to enter, so it does not change
  // under the person's eyes; offline, it waits until the connection is back.
  // After "Not now" it shows again only when asked for (the "Not syncing" button).
  if ((skipped && !asked) || sync.status !== 'signed-out' || sync.passcodeSet === null) return null;
  const choose = sync.passcodeSet === false;

  const skip = () => {
    try {
      localStorage.setItem(SKIPPED, '1');
    } catch {
      // Private mode: it will simply ask again next time.
    }
    setSkipped(true);
    onDismiss();
  };

  return (
    <div className="gate" role="dialog" aria-modal="true" aria-labelledby="gate-title">
      <div className="gate-card">
        <h1 className="wordmark">Daybook</h1>
        <h2 id="gate-title">{choose ? 'Choose a passcode' : 'Enter your passcode'}</h2>
        <p>
          {choose
            ? 'Your entries are kept in your database so every device shows the same book. You enter this passcode once on each device; it stays unlocked after that.'
            : 'Once, on this device. It stays unlocked after that, and shows the same book as your other devices.'}
        </p>
        <PasscodeForm key={choose ? 'choose' : 'enter'} mode={choose ? 'choose' : 'enter'} autoFocus />
        <button type="button" className="link gate-skip" onClick={skip}>
          Not now, keep entries on this device only
        </button>
      </div>
    </div>
  );
}

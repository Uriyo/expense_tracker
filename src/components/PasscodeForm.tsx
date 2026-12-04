import { useId, useState, type FormEvent } from 'react';
import { MIN_PASSCODE, useSync, type AuthOutcome } from '../sync/SyncProvider';

type Mode = 'enter' | 'choose' | 'change';

const LABELS: Record<Mode, { field: string; submit: string; busy: string }> = {
  enter: { field: 'Passcode', submit: 'Unlock', busy: 'Unlocking…' },
  choose: { field: 'Choose a passcode', submit: 'Set passcode', busy: 'Setting up…' },
  change: { field: 'New passcode', submit: 'Change passcode', busy: 'Changing…' },
};

interface PasscodeFormProps {
  mode: Mode;
  onDone?(): void;
  autoFocus?: boolean;
}

/**
 * Asks for the passcode, or (the first time, or to change it) a new one typed
 * twice. Digits bring up the number pad, but any characters are accepted.
 */
export function PasscodeForm({ mode, onDone, autoFocus }: PasscodeFormProps) {
  const sync = useSync();
  const id = useId();
  const [passcode, setPasscode] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const labels = LABELS[mode];
  const twice = mode !== 'enter';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!passcode) return setMessage({ text: 'Enter the passcode.', bad: true });
    if (twice && passcode.length < MIN_PASSCODE) {
      return setMessage({ text: `Use at least ${MIN_PASSCODE} characters.`, bad: true });
    }
    if (twice && passcode !== again) return setMessage({ text: 'The two passcodes do not match.', bad: true });
    setBusy(true);
    setMessage(null);
    const outcome: AuthOutcome =
      mode === 'enter'
        ? await sync.unlock(passcode)
        : mode === 'choose'
          ? await sync.choosePasscode(passcode)
          : await sync.changePasscode(passcode);
    setBusy(false);
    if (!outcome.ok) return setMessage({ text: outcome.message, bad: true });
    setPasscode('');
    setAgain('');
    if (mode === 'change') setMessage({ text: 'Passcode changed. Devices already unlocked stay unlocked.', bad: false });
    onDone?.();
  };

  const input = (value: string, set: (v: string) => void, label: string, focus: boolean) => (
    <label className="field">
      <span>{label}</span>
      <input
        className="input passcode"
        type="password"
        inputMode="numeric"
        autoComplete={mode === 'enter' ? 'current-password' : 'new-password'}
        autoFocus={focus}
        value={value}
        onChange={(event) => {
          set(event.target.value);
          setMessage(null);
        }}
        aria-invalid={message?.bad ?? false}
        aria-describedby={message ? `${id}-message` : undefined}
      />
    </label>
  );

  return (
    <form onSubmit={(event) => void submit(event)}>
      {/* Lets password managers file it under one name; never shown. */}
      <input type="text" name="username" autoComplete="username" value="Daybook" readOnly hidden />
      {input(passcode, setPasscode, labels.field, autoFocus ?? false)}
      {twice && input(again, setAgain, 'Type it again', false)}
      {message && (
        <p id={`${id}-message`} className={message.bad ? 'field-error' : 'field-help'} role={message.bad ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
      <div className="actions" style={{ marginTop: 16 }}>
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? labels.busy : labels.submit}
        </button>
      </div>
    </form>
  );
}

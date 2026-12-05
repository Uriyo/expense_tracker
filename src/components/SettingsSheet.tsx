import { useRef, useState } from 'react';
import { download, toBackupJSON, toCSV } from '../lib/backup';
import { CURRENCIES, currencySymbol } from '../lib/money';
import type { ClaudeModel, Settings } from '../lib/types';
import { sanitize, useStore } from '../state/store';
import { useSync } from '../sync/SyncProvider';
import { Segmented } from './bits';
import { Sheet } from './Sheet';
import { SyncSettings } from './SyncSettings';

const VOICE_LANGUAGES = [
  { code: 'en-IN', name: 'English (India)' },
  { code: 'en-US', name: 'English (US)' },
  { code: 'en-GB', name: 'English (UK)' },
  { code: 'hi-IN', name: 'Hindi' },
];

const speechSupported =
  typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

export function SettingsSheet({ onClose }: { onClose(): void }) {
  const { data, dispatch, today } = useStore();
  const { settings } = data;
  const [status, setStatus] = useState<string | null>(null);
  const [confirmErase, setConfirmErase] = useState(false);
  const [erasing, setErasing] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const sync = useSync();

  // What "erase" reaches depends on whether this device is unlocked and syncing.
  const linked = data.sync.userId !== null;
  const signedIn = linked && !['off', 'starting', 'signed-out', 'blocked'].includes(sync.status);
  const count = `${data.expenses.length} ${data.expenses.length === 1 ? 'expense' : 'expenses'}`;

  const erase = async () => {
    setErasing(true);
    const failure = await sync.eraseEverything();
    setErasing(false);
    setConfirmErase(false);
    setStatus(failure ?? (signedIn ? 'Everything was erased, here and in your database.' : 'Everything was erased from this device.'));
  };

  const set = (patch: Partial<Settings>) => dispatch({ type: 'settings', patch });

  const voiceOptions = VOICE_LANGUAGES.some((l) => l.code === settings.voiceLang)
    ? VOICE_LANGUAGES
    : [{ code: settings.voiceLang, name: `This device (${settings.voiceLang})` }, ...VOICE_LANGUAGES];

  const restore = async (picked: File | undefined) => {
    if (!picked) return;
    try {
      const restored = sanitize(JSON.parse(await picked.text()));
      if (!restored) throw new Error('not a backup');
      // The key is never written to a backup, so keep the one already on this device.
      dispatch({
        type: 'replace',
        data: { ...restored, settings: { ...restored.settings, apiKey: settings.apiKey, geminiKey: settings.geminiKey } },
      });
      setStatus(
        linked
          ? `Restored ${restored.expenses.length} expenses from the backup. They are merged with what is in your database.`
          : `Restored ${restored.expenses.length} expenses from the backup.`,
      );
    } catch {
      setStatus('That file is not a Daybook backup. Nothing was changed.');
    }
  };

  return (
    <Sheet title="Settings" onClose={onClose}>
      <div className="settings-group">
        <h3>Money</h3>
        <label className="field">
          <span>Currency</span>
          <select className="input" value={settings.currency} onChange={(event) => set({ currency: event.target.value })}>
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Monthly budget ({currencySymbol(settings.currency)})</span>
          <input
            className="input"
            inputMode="numeric"
            placeholder="No budget"
            value={settings.monthlyBudget ?? ''}
            onChange={(event) => {
              const value = Number(event.target.value.replace(/[^\d.]/g, ''));
              set({ monthlyBudget: value > 0 ? value : null });
            }}
          />
          <p className="field-help">The dashboard and monthly reports show how much of it is used.</p>
        </label>
        <div className="field">
          <span className="field-label">Week starts on</span>
          <Segmented
            label="Week starts on"
            value={settings.weekStart}
            onChange={(weekStart) => set({ weekStart })}
            options={[
              { value: 1, label: 'Monday' },
              { value: 0, label: 'Sunday' },
            ]}
          />
        </div>
      </div>

      <div className="settings-group">
        <h3>Appearance</h3>
        <div className="field">
          <Segmented
            label="Appearance"
            value={settings.theme}
            onChange={(theme) => set({ theme })}
            options={[
              { value: 'system', label: 'Match phone' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
          />
        </div>
      </div>

      <div className="settings-group">
        <h3>Voice</h3>
        {speechSupported ? (
          <label className="field">
            <span>Language you speak in</span>
            <select className="input" value={settings.voiceLang} onChange={(event) => set({ voiceLang: event.target.value })}>
              {voiceOptions.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p>This browser has no built-in voice input. The microphone key on your keyboard works in the message box instead. Chrome has it built in.</p>
        )}
      </div>

      <div className="settings-group">
        <h3>Read messages with Claude</h3>
        <p>
          Daybook reads your messages on this phone. With an Anthropic API key, Claude reads them instead, which copes
          better with long, messy or mixed-language sentences.
        </p>
        <label className="field">
          <span>Anthropic API key</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="sk-ant-…"
            value={settings.apiKey}
            onChange={(event) => set({ apiKey: event.target.value.trim() })}
          />
          <p className="field-help">
            Kept on this device only and left out of backups. When set, each message you send goes to Anthropic to be
            read, and is billed to this key. Without a connection Daybook reads it on the phone.
          </p>
        </label>
        {settings.apiKey && (
          <label className="field">
            <span>Model</span>
            <select className="input" value={settings.model} onChange={(event) => set({ model: event.target.value as ClaudeModel })}>
              <option value="claude-opus-5-5">Claude Opus 5.5 (most accurate)</option>
              <option value="claude-haiku-5-5">Claude Haiku 5.5 (faster, cheaper)</option>
            </select>
          </label>
        )}
      </div>

      <div className="settings-group">
        <h3>Read screenshots with Gemini</h3>
        <p>
          Send a screenshot of a Zepto, Swiggy or Instamart cart, or of a payment in CRED, Google Pay or PhonePe, in the
          chat and Google’s Gemini reads it for you to check.{' '}
          {__DEFAULT_GEMINI_KEY__
            ? 'This works without a key of your own. To use your own free quota instead, get a key at '
            : 'Gemini’s free tier is enough for this: get a key at '}
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
            aistudio.google.com/apikey
          </a>
          .
        </p>
        <label className="field">
          <span>Gemini API key</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={__DEFAULT_GEMINI_KEY__ ? 'Optional: the built-in key is used' : 'Paste your key'}
            value={settings.geminiKey}
            onChange={(event) => set({ geminiKey: event.target.value.trim() })}
          />
          <p className="field-help">
            Kept on this device only and left out of backups. Each screenshot you send goes to Google to be read. On the
            free tier Google may use what you send to improve its products, so the cart’s contents are seen by Google.
          </p>
        </label>
      </div>

      <SyncSettings />

      <div className="settings-group">
        <h3>Your data</h3>
        <p>
          {signedIn
            ? `${count}, kept in your database and on this device.`
            : linked
              ? `${count} on this device. Unlock it with your passcode above to sync them again.`
              : `${count}, stored only on this device. Clearing the browser's site data erases them, so save a backup now and then.`}
        </p>
        <div className="stack">
          <button type="button" className="btn" onClick={() => download(`daybook-backup-${today}.json`, toBackupJSON(data), 'application/json')}>
            Save a backup
          </button>
          <button type="button" className="btn" onClick={() => download(`daybook-expenses-${today}.csv`, toCSV(data), 'text/csv')}>
            Export as spreadsheet (CSV)
          </button>
          <button type="button" className="btn" onClick={() => file.current?.click()}>
            Restore from a backup
          </button>
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => {
              void restore(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          {confirmErase ? (
            <>
              <p className="field-error" role="alert">
                {signedIn
                  ? 'This deletes every expense and the whole chat from this device and from your database, so they disappear from your other devices too. It cannot be undone.'
                  : linked
                    ? 'This deletes the book from this device only. The copy in your database stays, and comes back when you unlock this device.'
                    : 'This deletes every expense and the whole chat from this device. It cannot be undone.'}
              </p>
              <div className="actions">
                <button type="button" className="btn danger" disabled={erasing} onClick={() => void erase()}>
                  {erasing ? 'Erasing…' : signedIn ? 'Erase everywhere' : 'Erase from this device'}
                </button>
                <button type="button" className="btn" disabled={erasing} onClick={() => setConfirmErase(false)}>
                  Keep my data
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="btn danger" onClick={() => setConfirmErase(true)}>
              Erase everything
            </button>
          )}
          {status && (
            <p className="quiet" role="status">
              {status}
            </p>
          )}
        </div>
      </div>
    </Sheet>
  );
}

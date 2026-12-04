import {
  BookOpenText,
  ChartNoAxesColumn,
  CloudAlert,
  CloudCheck,
  CloudOff,
  CloudUpload,
  Lock,
  MessageSquareText,
  RefreshCw,
  Settings as SettingsIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChatView } from './components/ChatView';
import { DashboardView } from './components/DashboardView';
import { EditSheet } from './components/EditSheet';
import { PasscodeGate } from './components/PasscodeGate';
import { ReportsView } from './components/ReportsView';
import { SettingsSheet } from './components/SettingsSheet';
import type { Period } from './lib/dates';
import type { Settings } from './lib/types';
import { StoreProvider, useStore } from './state/store';
import { UIContext, type UI } from './state/ui';
import { useAutoReports } from './state/useChat';
import { SyncProvider, useSync } from './sync/SyncProvider';

type Tab = 'chat' | 'dashboard' | 'reports';

const TABS: { id: Tab; label: string; Icon: typeof BookOpenText }[] = [
  { id: 'chat', label: 'Chat', Icon: MessageSquareText },
  { id: 'dashboard', label: 'Dashboard', Icon: ChartNoAxesColumn },
  { id: 'reports', label: 'Reports', Icon: BookOpenText },
];

const THEME_COLORS = { light: '#e8efe0', dark: '#0e1511' };

/** Applies the chosen appearance and keeps following the phone when set to match it. */
function useTheme(theme: Settings['theme']): void {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = resolved;
      document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute('content', THEME_COLORS[resolved]));
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
}

/**
 * True while the on-screen keyboard is up. Focus is not a reliable signal:
 * on Android, dismissing the keyboard with Back leaves the field focused.
 */
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let width = viewport.width;
    let tallest = viewport.height;
    const update = () => {
      // A rotation changes the full height, so start measuring again.
      if (viewport.width !== width) {
        width = viewport.width;
        tallest = viewport.height;
      }
      tallest = Math.max(tallest, viewport.height);
      setOpen(tallest - viewport.height > 150);
    };
    viewport.addEventListener('resize', update);
    return () => viewport.removeEventListener('resize', update);
  }, []);
  return open;
}

/**
 * Where the book stands with the database. A device that has not been unlocked
 * with the passcode says so, since its entries are not being saved anywhere
 * else; tapping that asks for the passcode. Otherwise tapping it opens Settings.
 */
function SyncBadge({ onOpen, onUnlock }: { onOpen(): void; onUnlock(): void }) {
  const sync = useSync();
  if (sync.status === 'off' || sync.status === 'starting') return null;
  if (sync.status === 'signed-out') {
    return (
      <button type="button" className="sync-locked" onClick={onUnlock}>
        <Lock size={16} aria-hidden="true" />
        Not syncing
      </button>
    );
  }
  const waiting = sync.pending === 1 ? '1 change waiting' : `${sync.pending} changes waiting`;
  const [Icon, label] =
    sync.status === 'syncing'
      ? ([RefreshCw, 'Syncing'] as const)
      : sync.status === 'synced'
        ? ([CloudCheck, 'Synced'] as const)
        : sync.status === 'pending'
          ? ([CloudUpload, `${waiting} to sync`] as const)
          : sync.status === 'offline'
            ? ([CloudOff, sync.pending > 0 ? `Offline, ${waiting}` : 'Offline'] as const)
            : ([CloudAlert, 'Sync needs attention'] as const);
  return (
    <button type="button" className="icon-btn sync-badge" data-status={sync.status} aria-label={`${label}. Open sync settings`} onClick={onOpen}>
      <Icon size={20} aria-hidden="true" />
    </button>
  );
}

function Shell() {
  const { data } = useStore();
  const [tab, setTab] = useState<Tab>('chat');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [report, setReport] = useState<Period | null>(null);
  const [askPasscode, setAskPasscode] = useState(false);
  const keyboardOpen = useKeyboardOpen();

  useTheme(data.settings.theme);
  useAutoReports();

  const ui = useMemo<UI>(
    () => ({
      openExpense: setEditingId,
      openReport: (period) => {
        setReport(period);
        setTab('reports');
      },
      openSettings: () => setSettingsOpen(true),
      goToChat: () => setTab('chat'),
    }),
    [],
  );

  const editing = editingId ? data.expenses.find((e) => e.id === editingId) : undefined;
  const closeEdit = useCallback(() => setEditingId(null), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  return (
    <UIContext.Provider value={ui}>
      <div className="app" data-keyboard={keyboardOpen ? '' : undefined}>
        <header className="topbar">
          <h1 className="wordmark">Daybook</h1>
          <div className="topbar-actions">
            <SyncBadge onOpen={ui.openSettings} onUnlock={() => setAskPasscode(true)} />
            <button type="button" className="icon-btn" aria-label="Settings" onClick={ui.openSettings}>
              <SettingsIcon size={22} aria-hidden="true" />
            </button>
          </div>
        </header>

        <main className="view">
          <ChatView active={tab === 'chat'} />
          {tab === 'dashboard' && <DashboardView />}
          {tab === 'reports' && <ReportsView target={report} onTarget={setReport} />}
        </main>

        <nav className="nav" aria-label="Sections">
          {TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => {
                if (id === 'reports' && tab === 'reports') setReport(null);
                setTab(id);
              }}
            >
              <Icon size={22} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
      </div>

      <PasscodeGate asked={askPasscode} onDismiss={() => setAskPasscode(false)} />
      {editing && <EditSheet key={editing.id} expense={editing} onClose={closeEdit} />}
      {settingsOpen && <SettingsSheet onClose={closeSettings} />}
    </UIContext.Provider>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <SyncProvider>
        <Shell />
      </SyncProvider>
    </StoreProvider>
  );
}

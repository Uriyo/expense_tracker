import { createContext, useContext, useEffect, useMemo, useReducer, useState, type Dispatch, type ReactNode } from 'react';
import { todayISO } from '../lib/dates';
import type { AppData } from '../lib/types';
import { emptyData, reducer, sanitize, type Action } from './reducer';

export { defaultSettings, emptyData, newId, sanitize, type Action } from './reducer';

const STORAGE_KEY = 'daybook:v1';

function load(): AppData {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return sanitize(JSON.parse(stored)) ?? emptyData();
  } catch {
    // Unreadable storage starts the book fresh rather than breaking the app.
  }
  return emptyData();
}

interface Store {
  data: AppData;
  dispatch: Dispatch<Action>;
  /** Today's date; updates when the day rolls over while the app is open. */
  today: string;
}

const StoreContext = createContext<Store | null>(null);

function useToday(): string {
  const [today, setToday] = useState(() => todayISO());
  useEffect(() => {
    const refresh = () => setToday(todayISO());
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return today;
}

/**
 * The book lives in this device's storage and is saved on every change, so the
 * app opens and works with no connection. Syncing it with the database is a
 * separate layer (src/sync) on top of this one.
 */
export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, dispatch] = useReducer(reducer, undefined, load);
  const today = useToday();

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Storage full or blocked: the session keeps working from memory.
    }
  }, [data]);

  useEffect(() => {
    // Ask the browser not to evict this data when the phone runs low on space.
    void navigator.storage?.persist?.();
  }, []);

  const value = useMemo(() => ({ data, dispatch, today }), [data, today]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside StoreProvider');
  return store;
}

import { createContext, useContext } from 'react';
import type { Period } from '../lib/dates';

/** Navigation that any screen can trigger. */
export interface UI {
  openExpense(id: string): void;
  openReport(period: Period): void;
  openSettings(): void;
  goToChat(): void;
}

export const UIContext = createContext<UI | null>(null);

export function useUI(): UI {
  const ui = useContext(UIContext);
  if (!ui) throw new Error('useUI must be used inside the app shell');
  return ui;
}

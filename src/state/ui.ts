import { createContext, useContext } from 'react';
import type { Period } from '../lib/dates';

/** Something for the chat to do on arrival: from a home-screen shortcut, a share, or another tab. */
export type ChatRequest =
  | { type: 'files'; files: File[] }
  | { type: 'text'; text: string }
  | { type: 'speak' }
  | { type: 'type' }
  | { type: 'screenshot' };

/** Navigation that any screen can trigger. */
export interface UI {
  openExpense(id: string): void;
  openReport(period: Period): void;
  openSettings(): void;
  goToChat(): void;
  /** Hands screenshots or a statement to the chat to read. */
  importFiles(files: File[]): void;
}

export const UIContext = createContext<UI | null>(null);

export function useUI(): UI {
  const ui = useContext(UIContext);
  if (!ui) throw new Error('useUI must be used inside the app shell');
  return ui;
}

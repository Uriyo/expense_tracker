import { categoryName } from './categories';
import type { AppData } from './types';

/**
 * A full backup. The API keys are left out so a backup file is safe to store
 * anywhere, and so is the sync bookkeeping, which only means something on the
 * device it came from.
 */
export function toBackupJSON(data: AppData): string {
  const { sync: _sync, ...book } = data;
  return JSON.stringify({ ...book, settings: { ...book.settings, apiKey: '', geminiKey: '' } }, null, 2);
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCSV(data: AppData): string {
  const rows = [...data.expenses]
    .sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1))
    .map((e) => [e.date, e.amount, categoryName(e.category), e.note, e.method ?? ''].map(csvCell).join(','));
  return ['Date,Amount,Category,Note,Paid with', ...rows].join('\n');
}

export function download(filename: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

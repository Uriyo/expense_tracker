import type { CSSProperties, ReactNode } from 'react';
import { categoryName } from '../lib/categories';
import { formatRelativeDay } from '../lib/dates';
import { formatMoney } from '../lib/money';
import type { CategoryId, Expense, PaymentMethod } from '../lib/types';

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank: 'Bank transfer',
  wallet: 'Wallet',
};

export function CategoryDot({ id }: { id: CategoryId }) {
  return <span className="dot" style={{ background: `var(--cat-${id})` } as CSSProperties} aria-hidden="true" />;
}

interface ExpenseRowProps {
  expense: Expense;
  currency: string;
  today: string;
  /** The date is left out of the row when it equals this one (the day it sits under). */
  contextDate?: string;
  onOpen(id: string): void;
}

/** One line of the book: what it was, where it was filed, and the amount. */
export function ExpenseRow({ expense, currency, today, contextDate, onOpen }: ExpenseRowProps) {
  const meta = [categoryName(expense.category)];
  if (expense.date !== contextDate) meta.push(formatRelativeDay(expense.date, today));
  if (expense.method) meta.push(METHOD_LABELS[expense.method]);
  return (
    <button type="button" className="row entry" onClick={() => onOpen(expense.id)}>
      <span className="what">
        <CategoryDot id={expense.category} />
        <span className="entry-text">
          <span className="entry-note">{expense.note}</span>
          <span className="entry-meta">{meta.join(', ')}</span>
        </span>
      </span>
      <span className="amt">{formatMoney(expense.amount, currency)}</span>
      <span className="visually-hidden">. Change this expense</span>
    </button>
  );
}

interface SegmentedProps<T extends string | number> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange(value: T): void;
}

export function Segmented<T extends string | number>({ label, value, options, onChange }: SegmentedProps<T>) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

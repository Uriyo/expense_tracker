import { useId, useState } from 'react';
import { CATEGORIES } from '../lib/categories';
import { currencySymbol } from '../lib/money';
import type { CategoryId, Expense, PaymentMethod } from '../lib/types';
import { useStore } from '../state/store';
import { CategoryDot, METHOD_LABELS } from './bits';
import { Sheet } from './Sheet';

const METHODS = Object.keys(METHOD_LABELS) as PaymentMethod[];

export function EditSheet({ expense, onClose }: { expense: Expense; onClose(): void }) {
  const { data, dispatch, today } = useStore();
  const [amount, setAmount] = useState(String(expense.amount));
  const [note, setNote] = useState(expense.note);
  const [category, setCategory] = useState<CategoryId>(expense.category);
  const [date, setDate] = useState(expense.date);
  const [method, setMethod] = useState<PaymentMethod | undefined>(expense.method);
  const [error, setError] = useState<string | null>(null);
  const formId = useId();

  const save = () => {
    const value = Number(amount.replace(/,/g, ''));
    if (!(value > 0) || !Number.isFinite(value)) {
      setError('Enter an amount above zero.');
      return;
    }
    dispatch({
      type: 'updateExpense',
      expense: {
        ...expense,
        amount: Math.round(value * 100) / 100,
        note: note.trim() || 'Expense',
        category,
        date: date && date <= today ? date : expense.date,
        method,
      },
    });
    onClose();
  };

  const remove = () => {
    dispatch({ type: 'deleteExpenses', ids: [expense.id] });
    onClose();
  };

  return (
    <Sheet
      title="Change expense"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn danger" onClick={remove}>
            Delete
          </button>
          <button type="submit" form={formId} className="btn primary">
            Save changes
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <label className="field">
          <span>Amount ({currencySymbol(data.settings.currency)})</span>
          <input
            className="input amount"
            inputMode="decimal"
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              setError(null);
            }}
            aria-invalid={error !== null}
            aria-describedby={error ? 'amount-error' : undefined}
          />
          {error && (
            <p className="field-error" id="amount-error" role="alert">
              {error}
            </p>
          )}
        </label>

        <label className="field">
          <span>What it was</span>
          <input className="input" value={note} maxLength={60} onChange={(event) => setNote(event.target.value)} />
        </label>

        <div className="field">
          <span className="field-label" id="edit-category">
            Category
          </span>
          <div className="choices" role="group" aria-labelledby="edit-category">
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                className="choice"
                aria-pressed={category === c.id}
                onClick={() => setCategory(c.id)}
              >
                <CategoryDot id={c.id} />
                {c.name}
              </button>
            ))}
          </div>
          {category !== expense.category && (
            <p className="field-help">Daybook will file “{note.trim() || 'this'}” here from now on.</p>
          )}
        </div>

        <label className="field">
          <span>Date</span>
          <input
            className="input"
            type="date"
            value={date}
            max={today}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>

        <div className="field">
          <span className="field-label" id="edit-method">
            Paid with
          </span>
          <div className="choices" role="group" aria-labelledby="edit-method">
            {METHODS.map((m) => (
              <button
                key={m}
                type="button"
                className="choice"
                aria-pressed={method === m}
                onClick={() => setMethod(method === m ? undefined : m)}
              >
                {METHOD_LABELS[m]}
              </button>
            ))}
          </div>
        </div>
      </form>
    </Sheet>
  );
}

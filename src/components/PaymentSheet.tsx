import { useId, useState } from 'react';
import { round2, sum } from '../lib/cart';
import { CATEGORIES } from '../lib/categories';
import { formatShort } from '../lib/dates';
import { currencySymbol, formatMoney, parseAmount } from '../lib/money';
import { KIND_NOTES, findLogged, type Payment } from '../lib/payment';
import type { ParsedExpense } from '../lib/parser';
import { readCategory } from '../lib/statement';
import type { CategoryId, PaymentMethod } from '../lib/types';
import { useStore } from '../state/store';
import { CategoryDot, METHOD_LABELS } from './bits';
import { Sheet } from './Sheet';

const METHODS = Object.keys(METHOD_LABELS) as PaymentMethod[];

interface PaymentSheetProps {
  payment: Payment;
  onLog(expense: ParsedExpense): void;
  /** `logged` is false when the sheet was closed without logging anything. */
  onClose(logged: boolean): void;
}

/**
 * A payment read from a receipt screenshot (CRED, Google Pay, PhonePe), laid
 * out to check before logging. It says so when the payment is not spending
 * (a card bill, money moved to one's own account) or is already in the book.
 */
export function PaymentSheet({ payment, onLog, onClose }: PaymentSheetProps) {
  const { data, today } = useStore();
  const currency = data.settings.currency;
  const money = (n: number) => formatMoney(n, currency);
  const formId = useId();

  // Checked once, against the book as it was when the screenshot arrived.
  const [logged] = useState(() => findLogged(payment, data.expenses));
  const [amountText, setAmountText] = useState(String(payment.amount));
  const [note, setNote] = useState(payment.payee);
  const [category, setCategory] = useState<CategoryId>(() => readCategory(payment.payee, payment.category, data.learned));
  const [date, setDate] = useState(payment.date);
  const [method, setMethod] = useState<PaymentMethod | undefined>(payment.method);
  const [error, setError] = useState<string | null>(null);

  const amount = parseAmount(amountText);

  const submit = () => {
    if (!(amount > 0)) {
      setError('Enter the amount paid.');
      return;
    }
    onLog({
      amount: round2(amount),
      note: note.trim().slice(0, 60) || payment.payee,
      category,
      date: date && date <= today ? date : payment.date,
      ...(method ? { method } : {}),
    });
    onClose(true);
  };

  return (
    <Sheet
      title={payment.app ? `${payment.app} payment` : 'Payment'}
      onClose={() => onClose(false)}
      footer={
        <>
          <button type="button" className="btn" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn primary" disabled={!(amount > 0)}>
            {amount > 0 ? `Log ${money(amount)}` : 'Log'}
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <p className="field-help cart-lead">Check what was read from the screenshot. Nothing is logged until you tap Log.</p>

        {payment.kind !== 'spend' && <p className="payment-note">{KIND_NOTES[payment.kind]}</p>}
        {logged && (
          <p className="payment-note">
            {logged.length === 1
              ? `Already in Daybook as “${logged[0].note}”, ${money(logged[0].amount)} on ${formatShort(logged[0].date)}.`
              : `Already in Daybook as ${logged.length} entries, ${money(sum(logged.map((e) => e.amount)))} on ${formatShort(logged[0].date)}.`}{' '}
            Logging it again counts it twice.
          </p>
        )}

        <label className="field">
          <span>Amount paid ({currencySymbol(currency)})</span>
          <input
            className="input amount"
            inputMode="decimal"
            value={amountText}
            onChange={(event) => {
              setAmountText(event.target.value);
              setError(null);
            }}
            aria-invalid={error !== null}
            aria-describedby={error ? `${formId}-error` : undefined}
          />
          {error && (
            <p className="field-error" id={`${formId}-error`} role="alert">
              {error}
            </p>
          )}
        </label>

        <label className="field">
          <span>What it was</span>
          <input className="input" value={note} maxLength={60} onChange={(event) => setNote(event.target.value)} />
          {note.trim() !== payment.payee && <p className="field-help">Paid to {payment.payee}.</p>}
        </label>

        <div className="field">
          <span className="field-label" id={`${formId}-category`}>
            Category
          </span>
          <div className="choices" role="group" aria-labelledby={`${formId}-category`}>
            {CATEGORIES.map((c) => (
              <button key={c.id} type="button" className="choice" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
                <CategoryDot id={c.id} />
                {c.name}
              </button>
            ))}
          </div>
        </div>

        <label className="field">
          <span>Date</span>
          <input className="input" type="date" value={date} max={today} onChange={(event) => setDate(event.target.value)} />
        </label>

        <div className="field">
          <span className="field-label" id={`${formId}-method`}>
            Paid with
          </span>
          <div className="choices" role="group" aria-labelledby={`${formId}-method`}>
            {METHODS.map((m) => (
              <button key={m} type="button" className="choice" aria-pressed={method === m} onClick={() => setMethod(method === m ? undefined : m)}>
                {METHOD_LABELS[m]}
              </button>
            ))}
          </div>
        </div>
      </form>
    </Sheet>
  );
}

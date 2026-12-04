import { X } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { cartToExpenses, defaultMode, linesTotal, payable, round2, sum, type Cart, type CartItem, type CartMode } from '../lib/cart';
import { categoryName } from '../lib/categories';
import { currencySymbol, formatMoney } from '../lib/money';
import { useStore } from '../state/store';
import { CategoryDot } from './bits';
import { Sheet } from './Sheet';

function toNumber(text: string): number {
  const value = Number(text.replace(/[,\s₹]/g, ''));
  return Number.isFinite(value) ? value : NaN;
}

interface CartSheetProps {
  cart: Cart;
  onLog(cart: Cart, mode: CartMode, total: number): void;
  /** `logged` is false when the sheet was closed without logging anything. */
  onClose(logged: boolean): void;
}

/**
 * What Claude read from a cart screenshot, laid out to check before logging:
 * the items with their prices, the fees, the savings and the total paid.
 */
export function CartSheet({ cart, onLog, onClose }: CartSheetProps) {
  const { data, today } = useStore();
  const currency = data.settings.currency;
  const money = (n: number) => formatMoney(n, currency);
  const formId = useId();

  const [items, setItems] = useState<CartItem[]>(cart.items);
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(cart.items.map((i) => [i.id, String(i.amount)])),
  );
  const [totalText, setTotalText] = useState(String(payable(cart)));
  const [date, setDate] = useState(cart.date);
  const [mode, setMode] = useState<CartMode>(() => defaultMode(cart));
  const [error, setError] = useState<string | null>(null);

  // The cart as it stands with the person's changes.
  const current: Cart = useMemo(
    () => ({
      ...cart,
      date: date && date <= today ? date : cart.date,
      items: items.map((i) => {
        const value = toNumber(prices[i.id] ?? '');
        return { ...i, amount: value > 0 ? round2(value) : 0 };
      }),
    }),
    [cart, items, prices, date, today],
  );
  const total = toNumber(totalText);
  const lines = linesTotal(current);
  const fees = sum(current.charges.map((c) => c.amount));
  const preview = useMemo(() => (total > 0 ? cartToExpenses(current, mode, total) : []), [current, mode, total]);
  const mismatch = total > 0 && current.items.length > 0 && Math.abs(lines - total) >= 1;

  /** Changing an item moves the total by the same amount, so the two stay in step. */
  const changeTotalBy = (delta: number) => {
    if (delta === 0 || !(total > 0)) return;
    setTotalText(String(Math.max(0, round2(total + delta))));
  };

  const setPrice = (item: CartItem, text: string) => {
    const before = toNumber(prices[item.id] ?? '');
    const after = toNumber(text);
    setPrices((p) => ({ ...p, [item.id]: text }));
    if (before > 0 && after > 0) changeTotalBy(round2(after - before));
    setError(null);
  };

  const remove = (item: CartItem) => {
    const amount = toNumber(prices[item.id] ?? '');
    setItems((list) => list.filter((i) => i.id !== item.id));
    if (amount > 0) changeTotalBy(-amount);
  };

  const submit = () => {
    if (!(total > 0)) {
      setError('Enter the total you paid.');
      return;
    }
    if (current.items.some((i) => !(i.amount > 0))) {
      setError('Every item needs a price above zero, or remove it.');
      return;
    }
    onLog(current, mode, total);
    onClose(true);
  };

  const title = cart.store ? `${cart.store} cart` : 'Cart';
  const symbol = currencySymbol(currency);

  return (
    <Sheet
      title={title}
      onClose={() => onClose(false)}
      footer={
        <>
          <button type="button" className="btn" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn primary" disabled={!(total > 0)}>
            {total > 0 ? `Log ${money(total)}` : 'Log'}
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

        {items.length > 0 && (
          <div className="field">
            <span className="field-label" id={`${formId}-items`}>
              Items
            </span>
            <ul className="cart-lines" aria-labelledby={`${formId}-items`}>
              {items.map((item) => (
                <li key={item.id} className="cart-line">
                  <CategoryDot id={item.category} />
                  <span className="cart-name">
                    {item.name}
                    <span className="cart-meta">
                      {item.quantity > 1 ? `×${item.quantity}, ` : ''}
                      {categoryName(item.category)}
                    </span>
                  </span>
                  <label className="cart-price">
                    <span className="visually-hidden">Price of {item.name}</span>
                    <span aria-hidden="true">{symbol}</span>
                    <input
                      className="input"
                      inputMode="decimal"
                      value={prices[item.id] ?? ''}
                      onChange={(event) => setPrice(item, event.target.value)}
                    />
                  </label>
                  <button type="button" className="icon-btn cart-remove" aria-label={`Remove ${item.name}`} onClick={() => remove(item)}>
                    <X size={18} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {(current.charges.length > 0 || current.savings > 0) && (
          <dl className="cart-bill">
            {current.charges.map((charge, i) => (
              <div key={`${charge.label}-${i}`}>
                <dt>{charge.label}</dt>
                <dd>{money(charge.amount)}</dd>
              </div>
            ))}
            {current.savings > 0 && (
              <div className="cart-saving">
                <dt>Savings</dt>
                <dd>−{money(current.savings)}</dd>
              </div>
            )}
          </dl>
        )}

        <label className="field">
          <span>Total paid ({symbol})</span>
          <input
            className="input amount"
            inputMode="decimal"
            value={totalText}
            onChange={(event) => {
              setTotalText(event.target.value);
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
          {mismatch && !error && (
            <p className="field-help">
              The lines above add up to {money(lines)}. Daybook logs the total paid, so check it matches your bill.
            </p>
          )}
        </label>

        {items.length > 0 && (
          <div className="field">
            <span className="field-label" id={`${formId}-mode`}>
              Log it as
            </span>
            <div className="choices" role="group" aria-labelledby={`${formId}-mode`}>
              <button type="button" className="choice" aria-pressed={mode === 'order'} onClick={() => setMode('order')}>
                One entry
              </button>
              <button type="button" className="choice" aria-pressed={mode === 'items'} onClick={() => setMode('items')}>
                Each item
              </button>
            </div>
            <p className="field-help">
              {mode === 'order'
                ? `${preview[0] ? `“${preview[0].note}”, filed under ${categoryName(preview[0].category)}.` : ''}`
                : `${preview.length} entries, each filed under its own category.${fees > 0 || mismatch || current.savings > 0 ? ' Fees go in one entry and savings are shared across the items, so they add up to the total paid.' : ''}`}
            </p>
          </div>
        )}

        <label className="field">
          <span>Date</span>
          <input className="input" type="date" value={date} max={today} onChange={(event) => setDate(event.target.value)} />
        </label>
      </form>
    </Sheet>
  );
}

import { describe, expect, it } from 'vitest';
import { cartToExpenses, defaultMode, linesTotal, payable, sum, type Cart } from './cart';

const zepto: Cart = {
  store: 'Zepto',
  date: '2026-12-04',
  items: [
    { id: 'a', name: 'Amul Taaza Milk 500 ml', quantity: 2, amount: 58, category: 'groceries' },
    { id: 'b', name: 'Lays Classic Salted', quantity: 1, amount: 20, category: 'groceries' },
    { id: 'c', name: 'Dove Shampoo 340 ml', quantity: 1, amount: 299, category: 'groceries' },
    { id: 'd', name: 'USB-C Cable', quantity: 1, amount: 199, category: 'shopping' },
  ],
  charges: [
    { label: 'Handling charge', amount: 11 },
    { label: 'Small cart fee', amount: 0.5 },
  ],
  savings: 50,
  total: 537.5,
};

const total = (items: { amount: number }[]) => sum(items.map((i) => i.amount));

describe('reading a cart', () => {
  it('adds up the lines of the bill', () => {
    expect(linesTotal(zepto)).toBe(537.5);
    expect(payable(zepto)).toBe(537.5);
    expect(payable({ ...zepto, total: 0 })).toBe(537.5);
  });

  it('logs each item when the cart spans categories', () => {
    expect(defaultMode(zepto)).toBe('items');
    expect(defaultMode({ ...zepto, items: zepto.items.slice(0, 3) })).toBe('order');
  });

  it('logs one entry for the order under its main category', () => {
    const [entry, ...rest] = cartToExpenses(zepto, 'order', 537.5);
    expect(rest).toHaveLength(0);
    expect(entry).toEqual({ amount: 537.5, note: 'Zepto order, 5 items', category: 'groceries', date: '2026-12-04' });
  });

  it('shares savings across items and keeps fees together, adding up to the total', () => {
    const entries = cartToExpenses(zepto, 'items', 537.5);
    expect(total(entries)).toBe(537.5);
    expect(entries.map((e) => e.note)).toEqual([
      'Amul Taaza Milk 500 ml ×2',
      'Lays Classic Salted',
      'Dove Shampoo 340 ml',
      'USB-C Cable',
      'Zepto fees and taxes',
    ]);
    expect(entries[3].category).toBe('shopping');
    expect(entries[4].amount).toBe(11.5);
    // Each item gives up its share of the 50 off.
    expect(entries[0].amount).toBeLessThan(58);
    expect(entries.every((e) => e.amount > 0)).toBe(true);
  });

  it('puts an unexplained extra into the fees rather than the items', () => {
    const entries = cartToExpenses({ ...zepto, savings: 0, charges: [] }, 'items', 600);
    expect(total(entries)).toBe(600);
    expect(entries.slice(0, 4).map((e) => e.amount)).toEqual([58, 20, 299, 199]);
    expect(entries[4]).toMatchObject({ note: 'Zepto fees and taxes', amount: 24 });
  });

  it('never logs a negative entry when savings exceed the items', () => {
    const cart: Cart = { ...zepto, items: [zepto.items[1]], charges: [{ label: 'Delivery', amount: 30 }], savings: 25, total: 25 };
    const entries = cartToExpenses(cart, 'items', 25);
    expect(total(entries)).toBe(25);
    expect(entries.every((e) => e.amount > 0)).toBe(true);
  });

  it('logs a cart with only a total as one order', () => {
    const swiggy: Cart = { store: 'Swiggy', date: '2026-12-03', items: [], charges: [], savings: 0, total: 412 };
    expect(cartToExpenses(swiggy, 'items', 412)).toEqual([
      { amount: 412, note: 'Swiggy order', category: 'food', date: '2026-12-03' },
    ]);
  });

  it('files an itemless Instamart order under groceries', () => {
    const cart: Cart = { store: 'Swiggy Instamart', date: '2026-12-03', items: [], charges: [], savings: 0, total: 300 };
    expect(cartToExpenses(cart, 'order', 300)[0].category).toBe('groceries');
  });

  it('logs nothing for a zero total', () => {
    expect(cartToExpenses(zepto, 'order', 0)).toEqual([]);
  });
});

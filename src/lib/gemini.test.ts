import { describe, expect, it } from 'vitest';
import { GeminiError, toCart } from './gemini';

const TODAY = '2026-12-04';
const base = { readable: true, problem: '', store: 'Zepto', items: [], charges: [], savings: 0, total: 0, date: '' };

describe('checking what Gemini read', () => {
  it('tidies items, charges and the date', () => {
    const cart = toCart(
      {
        ...base,
        items: [
          { name: '  Amul Milk 500 ml ', quantity: 2, amount: 58, category: 'groceries' },
          { name: 'Mystery', quantity: 0, amount: 10.456, category: 'snacks' },
          { name: 'Free gift', quantity: 1, amount: 0, category: 'other' },
        ],
        charges: [
          { label: 'Handling charge', amount: 11 },
          { label: 'Delivery fee', amount: 0 },
        ],
        savings: -5,
        total: 79.46,
        date: '2026-12-01',
      },
      TODAY,
    );
    expect(cart.items).toEqual([
      { id: 'item-0', name: 'Amul Milk 500 ml', quantity: 2, amount: 58, category: 'groceries' },
      { id: 'item-1', name: 'Mystery', quantity: 1, amount: 10.46, category: 'other' },
    ]);
    expect(cart.charges).toEqual([{ label: 'Handling charge', amount: 11 }]);
    expect(cart.savings).toBe(0);
    expect(cart.date).toBe('2026-12-01');
  });

  it('works the savings out from the total, whatever the model said', () => {
    const cart = toCart(
      {
        ...base,
        store: 'zepto',
        items: [{ name: 'Shampoo', quantity: 1, amount: 299, category: 'groceries' }],
        charges: [
          { label: 'Handling charge', amount: 11 },
          { label: 'Coupon ZEPTO50', amount: -50 },
        ],
        savings: 466,
        total: 260,
      },
      TODAY,
    );
    expect(cart.store).toBe('Zepto');
    expect(cart.charges).toEqual([{ label: 'Handling charge', amount: 11 }]);
    expect(cart.savings).toBe(50);
  });

  it('uses today for a missing or future date', () => {
    expect(toCart({ ...base, total: 100 }, TODAY).date).toBe(TODAY);
    expect(toCart({ ...base, total: 100, date: '2027-01-01' }, TODAY).date).toBe(TODAY);
  });

  it('passes on why an image could not be read', () => {
    expect(() => toCart({ ...base, readable: false, problem: 'This is a photo of a cat.' }, TODAY)).toThrow('This is a photo of a cat.');
  });

  it('refuses a cart with no prices at all', () => {
    expect(() => toCart(base, TODAY)).toThrow(GeminiError);
  });
});

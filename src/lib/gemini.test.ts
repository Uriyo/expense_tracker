import { describe, expect, it } from 'vitest';
import { GeminiError, toCart, toScreenshotRead } from './gemini';

const TODAY = '2026-12-04';
const base = { readable: true, problem: '', shows: 'cart' as const, store: 'Zepto', items: [], charges: [], savings: 0, total: 0, date: '' };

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

describe('reading a payment receipt', () => {
  const receipt = { ...base, shows: 'payment' as const, store: '' };
  const payment = { app: 'CRED', payee: 'RAMESH KUMAR', amount: 250, kind: 'spend', category: 'other', method: 'upi' };

  it('reads who was paid, how much, when and how', () => {
    expect(toScreenshotRead({ ...receipt, date: '2026-12-03', payment }, TODAY)).toEqual({
      shows: 'payment',
      payment: { app: 'CRED', payee: 'Ramesh Kumar', amount: 250, date: '2026-12-03', kind: 'spend', category: 'other', method: 'upi' },
    });
  });

  it('keeps a card bill apart from spending and leaves out a method it could not tell', () => {
    const read = toScreenshotRead(
      { ...receipt, date: '2027-01-01', payment: { ...payment, payee: 'HDFC credit card', amount: -12500, kind: 'card_bill', category: 'home', method: 'unknown' } },
      TODAY,
    );
    expect(read).toEqual({
      shows: 'payment',
      payment: { app: 'CRED', payee: 'HDFC credit card', amount: 12500, date: TODAY, kind: 'card_bill', category: 'home' },
    });
  });

  it('leaves a one-word name in capitals alone and falls back for values it does not know', () => {
    const read = toScreenshotRead({ ...receipt, payment: { ...payment, payee: ' IRCTC ', kind: 'gift', category: 'trains', method: 'cheque' } }, TODAY);
    expect(read).toEqual({
      shows: 'payment',
      payment: { app: 'CRED', payee: 'IRCTC', amount: 250, date: TODAY, kind: 'spend', category: 'other' },
    });
  });

  it('refuses a payment with no amount', () => {
    expect(() => toScreenshotRead({ ...receipt, payment: { ...payment, amount: 0 } }, TODAY)).toThrow('could not find the amount');
  });

  it('asks another model when the payment was not filled in', () => {
    let error: unknown;
    try {
      toScreenshotRead(receipt, TODAY);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(GeminiError);
    expect((error as GeminiError).tryAnother).toBe(true);
  });

  it('passes on why a receipt could not be read', () => {
    expect(() => toScreenshotRead({ ...receipt, readable: false, problem: 'This shows money you received, not spent.', payment }, TODAY)).toThrow(
      'This shows money you received, not spent.',
    );
  });

  it('still reads a cart as a cart', () => {
    const read = toScreenshotRead({ ...base, total: 412 }, TODAY);
    expect(read.shows).toBe('cart');
  });
});

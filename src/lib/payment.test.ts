import { describe, expect, it } from 'vitest';
import { findLogged, type Payment } from './payment';
import { readCategory } from './statement';
import type { Expense } from './types';

const payment: Payment = { app: 'CRED', payee: 'Ramesh Kumar', amount: 250, date: '2026-12-03', kind: 'spend', category: 'other', method: 'upi' };

function logged(date: string, amount: number, note: string, createdAt: number): Expense {
  return { id: `e${createdAt}`, amount, note, category: 'groceries', date, createdAt };
}

describe('a payment read from a receipt', () => {
  it('finds it in the book when it was already typed in', () => {
    expect(findLogged(payment, [logged('2026-12-03', 250, 'Vegetables', 1)])?.map((e) => e.note)).toEqual(['Vegetables']);
  });

  it('does not match a different amount or something logged long before', () => {
    expect(findLogged(payment, [logged('2026-12-03', 400, 'Vegetables', 1), logged('2026-11-01', 250, 'Vegetables', 2)])).toBeNull();
  });

  it('starts from the category taught for the payee, then the one read, then the keyword list', () => {
    expect(readCategory('Ramesh Kumar', 'other', { 'ramesh kumar': 'groceries' })).toBe('groceries');
    expect(readCategory('Swiggy', 'food', {})).toBe('food');
    expect(readCategory('Airtel recharge', 'other', {})).toBe('home');
    expect(readCategory('Ramesh Kumar', 'other', {})).toBe('other');
  });
});

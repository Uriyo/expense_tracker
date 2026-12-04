import { describe, expect, it } from 'vitest';
import { addByDefault, checkStatement, linesToExpenses, type StatementLine } from './statement';
import type { Expense } from './types';

let counter = 0;
function logged(date: string, amount: number, note: string, createdAt = (counter += 1000)): Expense {
  return { id: `e${createdAt}`, amount, note, category: 'food', date, createdAt };
}
function line(id: string, date: string, amount: number, name: string, kind: StatementLine['kind'] = 'spend'): StatementLine {
  return { id, date, amount, name, kind, category: 'food' };
}

describe('checking a statement against the book', () => {
  it('finds payments already logged, allowing for the bank posting them later', () => {
    const book = [logged('2026-11-01', 340, 'Swiggy'), logged('2026-11-02', 212, 'Uber')];
    const checked = checkStatement([line('a', '2026-11-03', 340, 'Swiggy'), line('b', '2026-11-03', 212, 'Uber'), line('c', '2026-11-03', 649, 'Netflix')], book);
    expect(checked.map((c) => c.logged?.map((e) => e.note) ?? null)).toEqual([['Swiggy'], ['Uber'], null]);
  });

  it('allows a rupee or two of difference, not more', () => {
    const book = [logged('2026-11-05', 499, 'Pizza'), logged('2026-11-05', 300, 'Movie')];
    const checked = checkStatement([line('a', '2026-11-05', 500, 'Dominos'), line('b', '2026-11-05', 350, 'PVR')], book);
    expect(checked.map((c) => c.logged !== null)).toEqual([true, false]);
  });

  it('does not match something logged long before', () => {
    const checked = checkStatement([line('a', '2026-11-20', 340, 'Swiggy')], [logged('2026-11-10', 340, 'Swiggy')]);
    expect(checked[0].logged).toBeNull();
  });

  it('pairs a repeated payment off day by day, using each entry once', () => {
    const book = [logged('2026-11-01', 20, 'Chai'), logged('2026-11-02', 20, 'Chai')];
    const lines = [line('a', '2026-11-01', 20, 'Tea stall'), line('b', '2026-11-02', 20, 'Tea stall'), line('c', '2026-11-03', 20, 'Tea stall')];
    const checked = checkStatement(lines, book);
    expect(checked.map((c) => c.logged?.[0].date ?? null)).toEqual(['2026-11-01', '2026-11-02', null]);
  });

  it('matches a cart logged item by item against the one payment', () => {
    const book = [logged('2026-11-02', 300, 'Milk', 5000), logged('2026-11-02', 150, 'Bread', 5001), logged('2026-11-02', 62.5, 'Fees', 5002)];
    const checked = checkStatement([line('a', '2026-11-02', 512.5, 'Zepto')], book);
    expect(checked[0].logged?.map((e) => e.note)).toEqual(['Milk', 'Bread', 'Fees']);
  });

  it('ticks only new spending by default', () => {
    const checked = checkStatement(
      [line('a', '2026-11-01', 340, 'Swiggy'), line('b', '2026-11-02', 649, 'Netflix'), line('c', '2026-11-05', 2000, 'ATM', 'cash'), line('d', '2026-11-07', 20000, 'Own account', 'transfer')],
      [logged('2026-11-01', 340, 'Swiggy')],
    );
    expect(checked.filter(addByDefault).map((c) => c.line.name)).toEqual(['Netflix']);
  });
});

describe('statement lines as entries', () => {
  it('keeps the date and method, and prefers a category the person taught', () => {
    const lines: StatementLine[] = [
      { id: 'a', date: '2026-11-08', amount: 649, name: 'Netflix', kind: 'spend', category: 'fun', method: 'card' },
      { id: 'b', date: '2026-11-06', amount: 80, name: 'Ramesh Kumar', kind: 'spend', category: 'other', method: 'upi' },
      { id: 'c', date: '2026-11-06', amount: 90, name: 'Big Bazaar', kind: 'spend', category: 'shopping' },
    ];
    expect(linesToExpenses(lines, { 'ramesh kumar': 'groceries' })).toEqual([
      { amount: 649, note: 'Netflix', category: 'fun', date: '2026-11-08', method: 'card' },
      { amount: 80, note: 'Ramesh Kumar', category: 'groceries', date: '2026-11-06', method: 'upi' },
      { amount: 90, note: 'Big Bazaar', category: 'shopping', date: '2026-11-06' },
    ]);
  });
});

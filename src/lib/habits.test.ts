import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import { missedHabits, quickPicks, quietYesterday } from './habits';
import type { CategoryId, Expense } from './types';

// Friday 4 December 2026.
const TODAY = '2026-12-04';
const at = (date: string, hour: number, minute = 0) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, hour, minute);
};

let counter = 0;
/** An entry typed in on `date` at `hour`, unless `loggedOn` says it was typed in later. */
function entry(date: string, hour: number, note: string, amount: number, category: CategoryId = 'food', loggedOn = date): Expense {
  counter += 1;
  return { id: `e${counter}`, note, amount, category, date, createdAt: at(loggedOn, hour).getTime() + counter };
}

/** `note` logged on each of the `days` days before today, at `hour`. */
function daily(note: string, amount: number, hour: number, days: number, category: CategoryId = 'food'): Expense[] {
  return Array.from({ length: days }, (_, i) => entry(addDays(TODAY, -(i + 1)), hour, note, amount, category));
}

describe('quick picks', () => {
  it('offers what is logged often, around this time of day first', () => {
    const book = [...daily('Chai', 20, 9, 6), ...daily('Dinner', 250, 21, 6), entry('2026-12-01', 13, 'Shoes', 2000, 'shopping')];
    expect(quickPicks(book, at(TODAY, 9)).map((p) => p.note)).toEqual(['Chai', 'Dinner']);
    expect(quickPicks(book, at(TODAY, 21)).map((p) => p.note)).toEqual(['Dinner', 'Chai']);
  });

  it('never offers a one-off, and keeps one amount per note', () => {
    const book = [...daily('Auto', 80, 9, 5, 'transport'), entry('2026-12-02', 9, 'Auto', 120, 'transport'), entry('2026-12-02', 9, 'Auto', 120, 'transport'), entry('2026-12-03', 9, 'Shoes', 2000)];
    const picks = quickPicks(book, at(TODAY, 9));
    expect(picks).toEqual([{ note: 'Auto', amount: 80, category: 'transport' }]);
  });

  it('keeps the category and payment method of the latest one', () => {
    const book = daily('Metro', 40, 9, 3, 'transport');
    book[0] = { ...book[0], method: 'upi', category: 'travel' };
    expect(quickPicks(book, at(TODAY, 9))[0]).toEqual({ note: 'Metro', amount: 40, category: 'travel', method: 'upi' });
  });

  it('leaves out what was logged a moment ago, and what is asked to be skipped', () => {
    const book = [...daily('Chai', 20, 9, 4), entry(TODAY, 9, 'Chai', 20), ...daily('Auto', 80, 9, 4, 'transport')];
    expect(quickPicks(book, at(TODAY, 9, 10)).map((p) => p.note)).toEqual(['Auto']);
    expect(quickPicks(book, at(TODAY, 10)).map((p) => p.note).sort()).toEqual(['Auto', 'Chai']);
    expect(quickPicks(book, at(TODAY, 10), 5, ['auto']).map((p) => p.note)).toEqual(['Chai']);
  });
});

describe('missed habits', () => {
  it('points out a daily entry an hour past its usual time', () => {
    const book = [...daily('Lunch', 150, 13, 10), ...daily('Chai', 20, 17, 10)];
    expect(missedHabits(book, at(TODAY, 13, 30))).toEqual([]);
    expect(missedHabits(book, at(TODAY, 14, 30))).toEqual([{ note: 'Lunch', amount: 150, category: 'food', usualHour: 13 }]);
  });

  it('is quiet once it has been logged today', () => {
    const book = [...daily('Lunch', 150, 13, 10), entry(TODAY, 12, 'lunch', 180)];
    expect(missedHabits(book, at(TODAY, 15))).toEqual([]);
  });

  it('suggests the usual amount', () => {
    const book = [...daily('Lunch', 150, 13, 7), entry('2026-11-20', 13, 'Lunch', 400)];
    expect(missedHabits(book, at(TODAY, 15))[0].amount).toBe(150);
  });

  it('needs a real habit: most days, typed in on the day', () => {
    const rare = [entry('2026-11-20', 13, 'Lunch', 150), entry('2026-11-27', 13, 'Lunch', 150), ...daily('Chai', 20, 9, 12)];
    expect(missedHabits(rare, at(TODAY, 15)).map((h) => h.note)).toEqual(['Chai']);
    // Typed in days later (from a statement, say): no usual time to go by.
    const backfilled = Array.from({ length: 10 }, (_, i) => entry(addDays(TODAY, -(i + 1)), 13, 'Lunch', 150, 'food', TODAY));
    expect(missedHabits(backfilled, at(TODAY, 15))).toEqual([]);
  });

  it('does not expect a weekday habit at the weekend', () => {
    const weekdays = Array.from({ length: 20 }, (_, i) => addDays(TODAY, -(i + 1))).filter((d) => ![0, 6].includes(new Date(d).getUTCDay()));
    const book = weekdays.map((d) => entry(d, 13, 'Office lunch', 120));
    expect(missedHabits(book, at(TODAY, 15)).map((h) => h.note)).toEqual(['Office lunch']);
    expect(missedHabits(book, at('2026-12-05', 15))).toEqual([]);
  });
});

describe('quiet yesterday', () => {
  it('asks only someone who logs most days', () => {
    const regular = Array.from({ length: 10 }, (_, i) => entry(addDays(TODAY, -(i + 2)), 12, 'Lunch', 150));
    expect(quietYesterday(regular, at(TODAY, 10))).toBe(true);
    expect(quietYesterday([...regular, entry('2026-12-03', 12, 'Lunch', 150)], at(TODAY, 10))).toBe(false);
    expect(quietYesterday(regular.slice(0, 5), at(TODAY, 10))).toBe(false);
  });
});

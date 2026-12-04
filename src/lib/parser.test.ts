import { describe, expect, it } from 'vitest';
import { cleanNote, normalizeNumbers, parseMessage, type ParseContext, type ParsedExpense } from './parser';

// Friday 4 December 2026; the week runs Mon 30 Nov - Sun 6 Dec.
const ctx: ParseContext = { today: '2026-12-04', weekStart: 1 };

function expenses(text: string, extra: Partial<ParseContext> = {}): ParsedExpense[] {
  const parsed = parseMessage(text, { ...ctx, ...extra });
  if (parsed.kind !== 'expenses') throw new Error(`"${text}" parsed as ${parsed.kind}`);
  return parsed.items;
}

function one(text: string, extra: Partial<ParseContext> = {}): ParsedExpense {
  const items = expenses(text, extra);
  expect(items, text).toHaveLength(1);
  return items[0];
}

describe('normalizeNumbers', () => {
  it.each([
    ['1,200', '1200'],
    ['1,20,000', '120000'],
    ['2k', '2000'],
    ['1.5k', '1500'],
    ['2 lakh', '200000'],
    ['two hundred and fifty', '250'],
    ['a hundred', '100'],
    ['5 hundred', '500'],
    ['coffee x2', 'coffee x2'],
    ['fifteen hundred', '1500'],
    ['two fifty', '250'],
    ['twenty five', '25'],
    ['one coffee', 'one coffee'],
    ['5 km', '5 km'],
    ['150,80', '150,80'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeNumbers(input)).toBe(expected);
  });
});

describe('cleanNote', () => {
  it.each([
    ['spent on lunch at truffles', 'Lunch at truffles'],
    ['paid for electricity bill', 'Electricity bill'],
    ['took an auto', 'Auto'],
    ['uber to airport', 'Uber to airport'],
    ['', ''],
  ])('%s -> %s', (input, expected) => {
    expect(cleanNote(input)).toBe(expected);
  });
});

describe('single expenses', () => {
  it('reads item then amount', () => {
    expect(one('coffee 150')).toMatchObject({ amount: 150, note: 'Coffee', category: 'food', date: '2026-12-04' });
  });

  it('reads amount then item', () => {
    expect(one('450 uber')).toMatchObject({ amount: 450, note: 'Uber', category: 'transport' });
  });

  it('reads a full sentence', () => {
    expect(one('Spent 250 on lunch at Truffles')).toMatchObject({ amount: 250, note: 'Lunch at Truffles', category: 'food' });
  });

  it('reads currency marks', () => {
    expect(one('paid rs 1200 for electricity bill')).toMatchObject({ amount: 1200, note: 'Electricity bill', category: 'home' });
    expect(one('₹99.50 chocolate')).toMatchObject({ amount: 99.5, category: 'food' });
    expect(one('groceries 800/-')).toMatchObject({ amount: 800, note: 'Groceries', category: 'groceries' });
    expect(one('recharge Rs.299')).toMatchObject({ amount: 299, category: 'home' });
  });

  it('reads thousands and shorthand', () => {
    expect(one('rent 18,500').amount).toBe(18500);
    expect(one('flight to goa 6.5k')).toMatchObject({ amount: 6500, category: 'travel' });
    expect(one('laptop 1.2 lakh')).toMatchObject({ amount: 120000, category: 'shopping' });
  });

  it('reads spoken numbers', () => {
    expect(one('spent two hundred and fifty on lunch')).toMatchObject({ amount: 250, note: 'Lunch' });
    expect(one('auto eighty')).toMatchObject({ amount: 80, note: 'Auto' });
  });

  it('ignores quantities, units and times', () => {
    expect(one('bought 2 shirts for 1500')).toMatchObject({ amount: 1500, note: '2 shirts', category: 'shopping' });
    expect(one('petrol 500 for 5 litres')).toMatchObject({ amount: 500, category: 'transport' });
    expect(one('dinner for 4 people 2400')).toMatchObject({ amount: 2400, category: 'food' });
    expect(one('lunch at 2pm 300')).toMatchObject({ amount: 300, note: 'Lunch' });
    expect(one('2kg rice 180')).toMatchObject({ amount: 180, category: 'groceries' });
    expect(one('coffee x2 300')).toMatchObject({ amount: 300 });
    expect(one('covid-19 test 500')).toMatchObject({ amount: 500 });
  });

  it('keeps model numbers out of the amount', () => {
    expect(one('iphone 15 79999')).toMatchObject({ amount: 79999, note: 'Iphone 15' });
    expect(one('insurance for 2026 12000')).toMatchObject({ amount: 12000 });
  });

  it('uses the only number when it is small', () => {
    expect(one('5 chai')).toMatchObject({ amount: 5, note: 'Chai', category: 'food' });
  });

  it('keeps names with "and" or "&" together', () => {
    expect(one('dinner with Rahul and Priya 1200')).toMatchObject({ amount: 1200, note: 'Dinner with Rahul and Priya' });
    expect(one('H&M 1500')).toMatchObject({ amount: 1500, note: 'H&M' });
    expect(one('petrol 500 and parking')).toMatchObject({ amount: 500, note: 'Petrol and parking' });
  });

  it('falls back to Other', () => {
    expect(one('zxcv 100')).toMatchObject({ category: 'other', note: 'Zxcv' });
    expect(one('200')).toMatchObject({ amount: 200, note: 'Expense', category: 'other' });
  });
});

describe('several expenses in one message', () => {
  it('splits on commas and "and"', () => {
    const items = expenses('coffee 150, auto 80 and lunch 250');
    expect(items.map((i) => [i.note, i.amount])).toEqual([['Coffee', 150], ['Auto', 80], ['Lunch', 250]]);
    expect(items.map((i) => i.category)).toEqual(['food', 'transport', 'food']);
  });

  it('splits a run with no punctuation, as speech arrives', () => {
    const items = expenses('coffee 150 auto 80 lunch 250');
    expect(items.map((i) => [i.note, i.amount])).toEqual([['Coffee', 150], ['Auto', 80], ['Lunch', 250]]);
  });

  it('splits amount-first runs', () => {
    const items = expenses('150 coffee 80 auto');
    expect(items.map((i) => [i.note, i.amount])).toEqual([['Coffee', 150], ['Auto', 80]]);
  });

  it('joins an item with no amount to the next one', () => {
    const items = expenses('tea 20, samosa and chutney 30');
    expect(items.map((i) => [i.note, i.amount])).toEqual([['Tea', 20], ['Samosa and chutney', 30]]);
  });

  it('handles new lines', () => {
    const items = expenses('milk 60\nbread 45\neggs 90');
    expect(items.map((i) => i.amount)).toEqual([60, 45, 90]);
    expect(items.every((i) => i.category === 'groceries')).toBe(true);
  });
});

describe('dates', () => {
  it.each([
    ['lunch 200 yesterday', '2026-12-03'],
    ['yesterday lunch 200', '2026-12-03'],
    ['lunch 200 day before yesterday', '2026-12-02'],
    ['lunch 200 today', '2026-12-04'],
    ['lunch 200 on monday', '2026-11-30'],
    ['lunch 200 last friday', '2026-11-27'],
    ['lunch 200 on 1 dec', '2026-12-01'],
    ['lunch 200 on dec 1', '2026-12-01'],
    ['lunch 200 on 28th november', '2026-11-28'],
    ['lunch 200 on 02/12', '2026-12-02'],
    ['lunch 200 3 days ago', '2026-12-01'],
    ['lunch 200 on the 2nd', '2026-12-02'],
    ['lunch 200 on 25 dec', '2025-12-25'],
  ])('%s -> %s', (text, date) => {
    const item = one(text);
    expect(item.date).toBe(date);
    expect(item.amount).toBe(200);
    expect(item.note).toBe('Lunch');
  });

  it('applies one date to every item', () => {
    const items = expenses('yesterday: coffee 150, auto 80');
    expect(items.map((i) => i.date)).toEqual(['2026-12-03', '2026-12-03']);
  });

  it('keeps separate dates separate', () => {
    const items = expenses('lunch 200 yesterday and dinner 500 today');
    expect(items.map((i) => i.date)).toEqual(['2026-12-03', '2026-12-04']);
  });

  it('does not mistake an amount for a year', () => {
    expect(one('rent on 1 dec 18500')).toMatchObject({ amount: 18500, date: '2026-12-01', note: 'Rent' });
    expect(one('gift 3 dec 2500')).toMatchObject({ amount: 2500, date: '2026-12-03' });
  });
});

describe('payment method', () => {
  it('reads how it was paid', () => {
    expect(one('lunch 250 via upi')).toMatchObject({ amount: 250, note: 'Lunch', method: 'upi' });
    expect(one('paid 500 cash for vegetables')).toMatchObject({ amount: 500, method: 'cash', category: 'groceries' });
    expect(one('shoes 3000 by credit card')).toMatchObject({ method: 'card', note: 'Shoes' });
    expect(one('gpay 120 chai')).toMatchObject({ method: 'upi', amount: 120 });
  });

  it('leaves it empty when not said', () => {
    expect(one('lunch 250').method).toBeUndefined();
  });
});

describe('categories', () => {
  it.each([
    ['swiggy 340', 'food'],
    ['zepto 560', 'groceries'],
    ['metro 40', 'transport'],
    ['myntra 2100', 'shopping'],
    ['wifi bill 799', 'home'],
    ['medicines 430', 'health'],
    ['netflix 649', 'fun'],
    ['hotel in jaipur 4200', 'travel'],
    ['train ticket 850', 'travel'],
    ['movie tickets 600', 'fun'],
    ['mobile recharge 299', 'home'],
    ['chicken biryani 320', 'food'],
    ['haircut 250', 'health'],
  ])('%s -> %s', (text, category) => {
    expect(one(text).category).toBe(category);
  });

  it('prefers what the user taught it', () => {
    expect(one('swiggy 340', { learned: { swiggy: 'groceries' } }).category).toBe('groceries');
    expect(one('sharma ji 500', { learned: { 'sharma ji': 'home' } }).category).toBe('home');
  });
});

describe('questions and commands', () => {
  it('answers totals', () => {
    expect(parseMessage('how much did I spend this week?', ctx)).toEqual({
      kind: 'query',
      query: { type: 'total', from: '2026-11-30', to: '2026-12-06', label: 'this week' },
    });
    expect(parseMessage('how much on food last month', ctx)).toEqual({
      kind: 'query',
      query: { type: 'total', from: '2026-11-01', to: '2026-11-30', label: 'last month', category: 'food' },
    });
    expect(parseMessage('total today', ctx)).toMatchObject({ kind: 'query', query: { from: '2026-12-04', to: '2026-12-04' } });
  });

  it('searches notes when the subject is not a category', () => {
    expect(parseMessage('how much on swiggy this month?', ctx)).toMatchObject({
      kind: 'query',
      query: { type: 'total', search: 'swiggy', from: '2026-12-01', to: '2026-12-31' },
    });
  });

  it('defaults to this month', () => {
    expect(parseMessage('how much have I spent so far', ctx)).toMatchObject({
      kind: 'query',
      query: { type: 'total', label: 'this month' },
    });
  });

  it('understands ranges in days and a named day', () => {
    expect(parseMessage('how much in the last 7 days?', ctx)).toMatchObject({
      kind: 'query',
      query: { from: '2026-11-28', to: '2026-12-04' },
    });
    expect(parseMessage('what did I spend on monday?', ctx)).toMatchObject({
      kind: 'query',
      query: { from: '2026-11-30', to: '2026-11-30' },
    });
    expect(parseMessage('this week', ctx)).toMatchObject({ kind: 'query', query: { label: 'this week' } });
  });

  it('finds the biggest expenses', () => {
    expect(parseMessage("what's my biggest expense this month?", ctx)).toMatchObject({
      kind: 'query',
      query: { type: 'biggest', label: 'this month' },
    });
  });

  it('asks for reports', () => {
    expect(parseMessage('weekly report', ctx)).toMatchObject({
      kind: 'query',
      query: { type: 'report', reportType: 'week', from: '2026-11-30', to: '2026-12-06' },
    });
    expect(parseMessage('report', ctx)).toMatchObject({
      kind: 'query',
      query: { type: 'report', reportType: 'week', from: '2026-11-30' },
    });
    expect(parseMessage('show me last month summary', ctx)).toMatchObject({
      kind: 'query',
      query: { type: 'report', reportType: 'month', from: '2026-11-01', to: '2026-11-30' },
    });
    expect(parseMessage('report for november', ctx)).toMatchObject({
      kind: 'query',
      query: { type: 'report', reportType: 'month', from: '2026-11-01' },
    });
  });

  it('recognises undo and help', () => {
    expect(parseMessage('undo', ctx).kind).toBe('undo');
    expect(parseMessage('delete last one', ctx).kind).toBe('undo');
    expect(parseMessage('help', ctx).kind).toBe('help');
  });

  it('does not log income as spending', () => {
    expect(parseMessage('got salary 50000', ctx).kind).toBe('income');
    expect(parseMessage('refund 300 from amazon', ctx).kind).toBe('income');
    expect(parseMessage('paid maid salary 3000', ctx).kind).toBe('expenses');
    expect(parseMessage('got salary 50000', { ...ctx, forceExpense: true }).kind).toBe('expenses');
  });

  it('treats an expense that starts like a question as an expense', () => {
    expect(parseMessage('show tickets 500', ctx).kind).toBe('expenses');
    expect(parseMessage('report card fee 500', ctx).kind).toBe('expenses');
  });

  it('says so when there is nothing to log', () => {
    expect(parseMessage('hello there', ctx).kind).toBe('unknown');
    expect(parseMessage('2 coffees and 1 sandwich', ctx).kind).toBe('unknown');
    expect(parseMessage('   ', ctx).kind).toBe('unknown');
  });
});

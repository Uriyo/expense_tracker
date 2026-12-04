import { describe, expect, it } from 'vitest';
import { answerQuery, lastLogged, removedText } from './answers';
import { toCSV } from './backup';
import { periodOf, shiftPeriod } from './dates';
import { buildReport, reportToText } from './report';
import { summarize } from './stats';
import { emptySync } from '../state/reducer';
import type { AppData, CategoryId, ChatMessage, Expense, Settings } from './types';

// Friday 4 December 2026; the week runs Mon 30 Nov - Sun 6 Dec.
const TODAY = '2026-12-04';
const settings: Settings = {
  currency: 'INR',
  weekStart: 1,
  monthlyBudget: null,
  voiceLang: 'en-IN',
  theme: 'system',
  apiKey: '',
  model: 'claude-opus-5-5',
  geminiKey: '',
};

let counter = 0;
function expense(date: string, amount: number, note: string, category: CategoryId): Expense {
  counter += 1;
  return { id: `e${counter}`, amount, note, category, date, createdAt: counter };
}

const book: Expense[] = [
  // this week (Mon 30 Nov onwards)
  expense('2026-11-30', 200, 'Lunch', 'food'),
  expense('2026-12-01', 18500, 'Rent', 'home'),
  expense('2026-12-03', 340, 'Swiggy', 'food'),
  expense('2026-12-04', 150, 'Coffee', 'food'),
  expense('2026-12-04', 80, 'Auto', 'transport'),
  // last week: Mon 23 - Sun 29 Nov
  expense('2026-11-23', 500, 'Groceries', 'groceries'),
  expense('2026-11-25', 300, 'Swiggy', 'food'),
  expense('2026-11-28', 2000, 'Shoes', 'shopping'), // Saturday: after "this point" of the week
  // earlier in November
  expense('2026-11-02', 1000, 'Medicines', 'health'),
];

describe('summarize', () => {
  const week = periodOf('week', TODAY, 1);
  const summary = summarize(book, week, TODAY);

  it('totals the period', () => {
    expect(week).toEqual({ type: 'week', start: '2026-11-30', end: '2026-12-06' });
    expect(summary.total).toBe(19270);
    expect(summary.count).toBe(5);
  });

  it('counts only the days that have happened', () => {
    expect(summary.totalDays).toBe(7);
    expect(summary.elapsedDays).toBe(5);
    expect(summary.isCurrent).toBe(true);
    expect(summary.dailyAverage).toBe(19270 / 5);
    expect(summary.noSpendDays).toBe(1); // Wednesday 2 Dec
    expect(summary.days).toHaveLength(7);
  });

  it('ranks categories and shares', () => {
    expect(summary.categories.map((c) => c.id)).toEqual(['home', 'food', 'transport']);
    expect(summary.categories[1].total).toBe(690);
    expect(summary.categories.reduce((acc, c) => acc + c.share, 0)).toBeCloseTo(1);
  });

  it('compares an unfinished week with the same days of the week before', () => {
    expect(summary.previous.total).toBe(2800);
    expect(summary.previous.comparable).toBe(800); // Mon-Fri only: the Saturday shoes are left out
  });

  it('compares a finished week with the whole week before', () => {
    const lastWeek = summarize(book, shiftPeriod(week, -1), TODAY);
    expect(lastWeek.isCurrent).toBe(false);
    expect(lastWeek.elapsedDays).toBe(7);
    expect(lastWeek.total).toBe(2800);
    expect(lastWeek.previous.comparable).toBe(0);
  });

  it('finds the busiest day and the biggest expenses', () => {
    expect(summary.busiestDay?.date).toBe('2026-12-01');
    expect(summary.biggest[0].note).toBe('Rent');
  });

  it('groups repeated notes', () => {
    const november = summarize(book, periodOf('month', '2026-11-15', 1), TODAY);
    expect(november.total).toBe(4000);
    expect(november.topNotes[0]).toMatchObject({ note: 'Shoes', total: 2000, count: 1 });
  });
});

describe('reports', () => {
  it('describes a week in plain sentences', () => {
    const report = buildReport(book, periodOf('week', TODAY, 1), TODAY, settings);
    expect(report.title).toBe('Week of 30 Nov – 6 Dec');
    expect(report.nickname).toBe('This week');
    expect(report.comparison?.delta).toBe(18470);
    expect(report.comparison?.against).toBe('at this point last week');
    expect(report.insights[0]).toBe('₹18,470 more than at this point last week.');
    expect(report.insights).toContain('Home & bills took the largest share: ₹18,500, 96% of the total.');
    expect(report.insights).toContain('Tuesday was the most expensive day, at ₹18,500.');
    expect(report.insights).toContain('1 day with nothing spent.');
  });

  it('tracks the monthly budget', () => {
    const month = periodOf('month', TODAY, 1);
    const within = buildReport(book, month, TODAY, { ...settings, monthlyBudget: 40000 });
    expect(within.budget).toMatchObject({ level: 'ok', used: 19070 });
    expect(within.budget?.projected).toBeCloseTo((19070 / 4) * 31);
    const over = buildReport(book, month, TODAY, { ...settings, monthlyBudget: 15000 });
    expect(over.budget?.level).toBe('over');
    expect(over.insights).toContain('Over the ₹15,000 budget by ₹4,070.');
    expect(buildReport(book, periodOf('week', TODAY, 1), TODAY, { ...settings, monthlyBudget: 40000 }).budget).toBeNull();
  });

  it('has nothing to say about an empty period', () => {
    const report = buildReport(book, periodOf('month', '2026-08-10', 1), TODAY, settings);
    expect(report.insights).toEqual([]);
    expect(reportToText(report, settings)).toBe('Daybook: August 2026\nNothing was logged in this period.');
  });

  it('writes a shareable text version', () => {
    const text = reportToText(buildReport(book, periodOf('week', '2026-11-25', 1), TODAY, settings), settings);
    expect(text).toContain('Daybook: Week of 23 – 29 Nov');
    expect(text).toContain('Total: ₹2,800 across 3 expenses');
    expect(text).toContain('Shopping: ₹2,000 (71%)');
    expect(text).toContain('- Largest single expense: Shoes, ₹2,000 on Sat 28 Nov.');
  });

  it('states the change against the period before, when there is one', () => {
    const two = [expense('2026-11-10', 1000, 'Groceries', 'groceries'), expense('2026-11-17', 1500, 'Groceries', 'groceries')];
    const up = buildReport(two, periodOf('week', '2026-11-17', 1), TODAY, settings);
    expect(up.insights[0]).toBe('₹500 more than the week before, a 50% rise.');
    const none = buildReport(two, periodOf('week', '2026-11-10', 1), TODAY, settings);
    expect(none.comparison).toBeNull();
  });
});

describe('answers', () => {
  const range = { from: '2026-11-30', to: '2026-12-06', label: 'this week' };

  it('totals a range', () => {
    expect(answerQuery({ type: 'total', ...range }, book)).toEqual({
      kind: 'text',
      text: 'Spent this week, across 5 expenses.',
      amount: 19270,
    });
  });

  it('filters by category and by note', () => {
    expect(answerQuery({ type: 'total', ...range, category: 'food' }, book)).toMatchObject({ amount: 690 });
    expect(answerQuery({ type: 'total', ...range, search: 'swiggy' }, book)).toMatchObject({
      text: '“swiggy” this week, across 1 expense.',
      amount: 340,
    });
  });

  it('says so when nothing matches', () => {
    expect(answerQuery({ type: 'total', ...range, category: 'travel' }, book)).toEqual({
      kind: 'text',
      text: 'Nothing logged for travel this week.',
    });
  });

  it('lists the biggest expenses', () => {
    const answer = answerQuery({ type: 'biggest', ...range }, book);
    expect(answer).toMatchObject({ kind: 'entries', title: 'Biggest this week' });
    if (answer.kind === 'entries') expect(answer.expenseIds).toHaveLength(3);
  });

  it('finds what the last message logged, skipping ones already removed', () => {
    const [lunch, rent, swiggy] = book;
    const messages: ChatMessage[] = [
      { id: 'm1', at: 1, role: 'app', kind: 'entries', expenseIds: [lunch.id, rent.id], logged: true },
      { id: 'm2', at: 2, role: 'app', kind: 'entries', expenseIds: [swiggy.id], logged: false, title: 'Biggest' },
      { id: 'm3', at: 3, role: 'app', kind: 'entries', expenseIds: ['gone'], logged: true },
    ];
    expect(lastLogged(messages, book).map((e) => e.note)).toEqual(['Lunch', 'Rent']);
    expect(removedText([lunch, rent], settings)).toBe('Removed Lunch (₹200) and Rent (₹18,500).');
  });
});

describe('backup', () => {
  it('exports a spreadsheet with quoting', () => {
    const data: AppData = {
      version: 1,
      expenses: [expense('2026-12-01', 99.5, 'Tea, "special"', 'food')],
      messages: [],
      settings,
      learned: {},
      reportMarks: {},
      sync: emptySync(),
    };
    expect(toCSV(data)).toBe('Date,Amount,Category,Note,Paid with\n2026-12-01,99.5,Food & drinks,"Tea, ""special""",');
  });
});

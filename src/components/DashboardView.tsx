import { ChevronLeft, ChevronRight, FileText, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { categoryName } from '../lib/categories';
import { formatPeriodDates, formatPeriodName, formatRelativeDay, periodOf, shiftPeriod } from '../lib/dates';
import { formatMoneyRound } from '../lib/money';
import { budgetStatus, comparisonFor } from '../lib/report';
import { summarize } from '../lib/stats';
import type { CategoryId, Expense, PeriodType } from '../lib/types';
import { useStore } from '../state/store';
import { useUI } from '../state/ui';
import { ExpenseRow, Section, Segmented } from './bits';
import { BudgetMeter, CategoryBars, DayChart, DeltaLine } from './PeriodViews';

function heroLabel(name: string, type: PeriodType): string {
  if (/^(This|Last)/.test(name)) return `Spent ${name.toLowerCase()}`;
  return type === 'month' ? `Spent in ${name}` : `Spent ${name}`;
}

export function DashboardView() {
  const { data, today } = useStore();
  const ui = useUI();
  const { settings, expenses } = data;
  const [type, setType] = useState<PeriodType>('week');
  const [offset, setOffset] = useState(0);
  const [category, setCategory] = useState<CategoryId | null>(null);
  const [search, setSearch] = useState('');

  const period = useMemo(
    () => shiftPeriod(periodOf(type, today, settings.weekStart), offset),
    [type, today, settings.weekStart, offset],
  );
  const summary = useMemo(() => summarize(expenses, period, today), [expenses, period, today]);
  const comparison = useMemo(() => comparisonFor(summary, today, settings), [summary, today, settings]);
  const budget = budgetStatus(summary, settings.monthlyBudget);
  const money = (n: number) => formatMoneyRound(n, settings.currency);

  const name = formatPeriodName(period, today, settings.weekStart);
  const dates = formatPeriodDates(period);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return summary.expenses.filter(
      (e) =>
        (!category || e.category === category) &&
        (!needle || e.note.toLowerCase().includes(needle) || categoryName(e.category).toLowerCase().includes(needle)),
    );
  }, [summary.expenses, category, search]);

  const byDay = useMemo(() => {
    const groups: { date: string; items: Expense[] }[] = [];
    for (const e of visible) {
      const last = groups[groups.length - 1];
      if (last && last.date === e.date) last.items.push(e);
      else groups.push({ date: e.date, items: [e] });
    }
    return groups;
  }, [visible]);

  if (expenses.length === 0) {
    return (
      <div className="scroll">
        <div className="empty">
          <h2>The book is empty</h2>
          <p>Log an expense in the chat and this page fills itself in: totals, a chart of each day, and where the money went.</p>
          <button type="button" className="btn primary" onClick={ui.goToChat}>
            Log an expense
          </button>
          <StatementButton />
        </div>
      </div>
    );
  }

  const changeType = (next: PeriodType) => {
    setType(next);
    setOffset(0);
    setCategory(null);
  };
  const step = (by: number) => {
    setOffset((o) => o + by);
    setCategory(null);
  };

  return (
    <div className="scroll">
      <div className="scope">
        <Segmented
          label="Period length"
          value={type}
          onChange={changeType}
          options={[
            { value: 'week', label: 'Week' },
            { value: 'month', label: 'Month' },
          ]}
        />
        <div className="stepper">
          <button type="button" className="icon-btn" aria-label={`Earlier ${type}`} onClick={() => step(-1)}>
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
          <div className="stepper-label" aria-live="polite">
            {name}
            {name !== dates && <small>{dates}</small>}
          </div>
          <button type="button" className="icon-btn" aria-label={`Later ${type}`} disabled={offset >= 0} onClick={() => step(1)}>
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="hero">
        <p className="hero-label">{heroLabel(name, type)}</p>
        <p className="hero-figure">{money(summary.total)}</p>
        {summary.count === 0 ? (
          <p className="facts">Nothing logged in this {type}.</p>
        ) : (
          <>
            <DeltaLine comparison={comparison} currency={settings.currency} />
            <p className="facts">
              {money(summary.dailyAverage)} a day on average, across {summary.count} {summary.count === 1 ? 'expense' : 'expenses'}
            </p>
          </>
        )}
        {budget && <BudgetMeter budget={budget} currency={settings.currency} />}
      </div>

      {summary.count > 0 && (
        <>
          <DayChart summary={summary} today={today} currency={settings.currency} />

          <Section title="Where it went">
            <CategoryBars
              categories={summary.categories}
              currency={settings.currency}
              selected={category}
              onSelect={(id) => setCategory((current) => (current === id ? null : id))}
            />
          </Section>

          {summary.topNotes.length > 1 && (
            <Section title="Most spent on">
              <div>
                {summary.topNotes.slice(0, 5).map((n) => (
                  <div className="plain-row" key={n.note}>
                    <span className="name">
                      {n.note}
                      {n.count > 1 && <small>{n.count} times</small>}
                    </span>
                    <span className="num">{money(n.total)}</span>
                  </div>
                ))}
              </div>
            </Section>
          )}

          <Section
            title={category ? categoryName(category) : 'Every expense'}
            action={
              category && (
                <button type="button" className="chip" onClick={() => setCategory(null)}>
                  Show all
                  <X size={16} aria-hidden="true" />
                </button>
              )
            }
          >
            <input
              className="search"
              type="search"
              value={search}
              placeholder="Search this period"
              aria-label="Search expenses in this period"
              onChange={(event) => setSearch(event.target.value)}
            />
            <div className="list">
              {byDay.length === 0 && <p className="quiet" style={{ paddingTop: 12 }}>No expense matches that.</p>}
              {byDay.map((group) => (
                <div key={group.date}>
                  <h3 className="list-day">{formatRelativeDay(group.date, today)}</h3>
                  {group.items.map((e) => (
                    <ExpenseRow key={e.id} expense={e} currency={settings.currency} today={today} contextDate={group.date} onOpen={ui.openExpense} />
                  ))}
                </div>
              ))}
            </div>
          </Section>
        </>
      )}

      <div className="statement-catch-up">
        <p>Missed some? Daybook can read a bank or card statement and add what is not here yet.</p>
        <StatementButton />
      </div>
    </div>
  );
}

/** Picks a statement (PDF or CSV) and hands it to the chat, which reads it and asks what to add. */
function StatementButton() {
  const ui = useUI();
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="btn" onClick={() => picker.current?.click()}>
        <FileText size={18} aria-hidden="true" /> Catch up from a statement
      </button>
      <input
        ref={picker}
        type="file"
        accept="application/pdf,.pdf,text/csv,.csv"
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (files.length > 0) ui.importFiles(files);
        }}
      />
    </>
  );
}

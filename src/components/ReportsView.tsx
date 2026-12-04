import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Share2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { categoryName } from '../lib/categories';
import { formatPeriodDates, formatPeriodName, periodOf, shiftPeriod, type Period } from '../lib/dates';
import { formatMoneyRound } from '../lib/money';
import { buildReport, reportToText } from '../lib/report';
import { inRange, sum } from '../lib/stats';
import type { PeriodType } from '../lib/types';
import { useStore } from '../state/store';
import { useUI } from '../state/ui';
import { CategoryDot, ExpenseRow, Section, Segmented } from './bits';
import { BudgetMeter, DayChart, DeltaLine } from './PeriodViews';

const MAX_PERIODS = { week: 52, month: 36 };

export function ReportsView({ target, onTarget }: { target: Period | null; onTarget(period: Period | null): void }) {
  const { data, today } = useStore();
  const ui = useUI();
  const { expenses, settings } = data;
  const [type, setType] = useState<PeriodType>('week');

  const rows = useMemo(() => {
    const earliest = expenses.reduce((min, e) => (e.date < min ? e.date : min), today);
    const out: { period: Period; total: number; count: number }[] = [];
    let period = periodOf(type, today, settings.weekStart);
    for (let i = 0; i < MAX_PERIODS[type] && period.end >= earliest; i++) {
      const list = inRange(expenses, period.start, period.end);
      if (list.length > 0 || i === 0) out.push({ period, total: sum(list), count: list.length });
      period = shiftPeriod(period, -1);
    }
    return out;
  }, [expenses, type, today, settings.weekStart]);

  if (target) return <ReportDetail period={target} onBack={() => onTarget(null)} />;

  if (expenses.length === 0) {
    return (
      <div className="scroll">
        <div className="empty">
          <h2>No reports yet</h2>
          <p>A report is written for every week and month you log expenses in. The newest one is also posted in the chat when the period closes.</p>
          <button type="button" className="btn primary" onClick={ui.goToChat}>
            Log an expense
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="scroll">
      <div className="scope">
        <Segmented<PeriodType>
          label="Report length"
          value={type}
          onChange={setType}
          options={[
            { value: 'week', label: 'Weekly' },
            { value: 'month', label: 'Monthly' },
          ]}
        />
      </div>
      <ul>
        {rows.map(({ period, total, count }, i) => {
          const name = formatPeriodName(period, today, settings.weekStart);
          const dates = formatPeriodDates(period);
          return (
            <li key={period.start}>
              <button type="button" className="report-row" onClick={() => onTarget(period)}>
                <span className="name">
                  {name}
                  <small>
                    {name !== dates ? `${dates}, ` : ''}
                    {i === 0 ? 'in progress' : `${count} ${count === 1 ? 'expense' : 'expenses'}`}
                  </small>
                </span>
                <span className="num">{formatMoneyRound(total, settings.currency)}</span>
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ReportDetail({ period, onBack }: { period: Period; onBack(): void }) {
  const { data, today } = useStore();
  const ui = useUI();
  const { settings, expenses } = data;
  const [shared, setShared] = useState<string | null>(null);
  const report = useMemo(() => buildReport(expenses, period, today, settings), [expenses, period, today, settings]);
  const { summary } = report;
  const money = (n: number) => formatMoneyRound(n, settings.currency);

  const share = async () => {
    const text = reportToText(report, settings);
    try {
      if (navigator.share) {
        await navigator.share({ title: `Daybook: ${report.title}`, text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setShared('Copied to the clipboard.');
    } catch (error) {
      // Closing the share sheet is not a failure worth reporting.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setShared('This browser would not share or copy the report.');
    }
  };

  // The first insight is the comparison, which the line under the total already states.
  const extraInsights = report.comparison ? report.insights.slice(1) : report.insights;

  const progress = summary.isCurrent
    ? `${report.nickname || 'In progress'}, day ${summary.elapsedDays} of ${summary.totalDays}`
    : report.nickname;

  return (
    <div className="scroll">
      <button type="button" className="back" onClick={onBack}>
        <ChevronLeft size={22} aria-hidden="true" />
        All reports
      </button>

      <div className="report-title">
        <h2>{report.title}</h2>
        {progress && <p>{progress}</p>}
      </div>

      <div className="hero">
        <p className="hero-figure">{money(summary.total)}</p>
        {summary.count === 0 ? (
          <p className="facts">Nothing was logged in this period.</p>
        ) : (
          <>
            <DeltaLine comparison={report.comparison} currency={settings.currency} />
            <p className="facts">
              {money(summary.dailyAverage)} a day on average, across {summary.count} {summary.count === 1 ? 'expense' : 'expenses'}
            </p>
          </>
        )}
        {report.budget && <BudgetMeter budget={report.budget} currency={settings.currency} />}
      </div>

      {summary.count > 0 && (
        <>
          {extraInsights.length > 0 && (
            <Section title="What stood out">
              <ul className="insights">
                {extraInsights.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </Section>
          )}

          <DayChart summary={summary} today={today} currency={settings.currency} />

          <Section title="Where it went">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Category</th>
                  <th scope="col" className="num">
                    Spent
                  </th>
                  <th scope="col" className="num">
                    Share
                  </th>
                  {report.comparison && (
                    <th scope="col" className="num">
                      Change
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {summary.categories.map((c) => {
                  const delta = c.total - c.previous;
                  return (
                    <tr key={c.id}>
                      <td className="strong">
                        <CategoryDot id={c.id} /> {categoryName(c.id)}
                      </td>
                      <td className="num strong">{money(c.total)}</td>
                      <td className="num">{Math.round(c.share * 100)}%</td>
                      {report.comparison && (
                        <td className="num">
                          {c.previous === 0 ? (
                            'New'
                          ) : Math.abs(delta) < 1 ? (
                            'Same'
                          ) : (
                            <span className="change">
                              {delta > 0 ? <ArrowUpRight size={14} aria-label="Up" /> : <ArrowDownRight size={14} aria-label="Down" />}
                              {money(Math.abs(delta))}
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {report.comparison && <p className="field-help">Change is measured against {report.comparison.against}.</p>}
          </Section>

          <Section title="Biggest expenses">
            <div className="list">
              {summary.biggest.map((e) => (
                <ExpenseRow key={e.id} expense={e} currency={settings.currency} today={today} onOpen={ui.openExpense} />
              ))}
            </div>
          </Section>

          <section className="section">
            <div className="actions">
              <button type="button" className="btn primary" onClick={() => void share()}>
                <Share2 size={18} aria-hidden="true" />
                Share this report
              </button>
              {shared && (
                <span className="quiet" role="status">
                  {shared}
                </span>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

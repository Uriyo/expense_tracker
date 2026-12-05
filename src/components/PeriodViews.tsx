import { ArrowDownRight, ArrowUpRight, CircleAlert, Minus, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { categoryName } from '../lib/categories';
import { formatShort, formatWeekdayNarrow, fromISO } from '../lib/dates';
import { formatMoney, formatMoneyRound } from '../lib/money';
import type { BudgetStatus, Comparison } from '../lib/report';
import type { CategoryTotal, Summary } from '../lib/stats';
import type { CategoryId } from '../lib/types';
import { CategoryDot } from './bits';
import { ColumnChart, type Column } from './ColumnChart';

/** Pieces shared by the dashboard and the report page: both describe one period. */

export function DeltaLine({ comparison, currency }: { comparison: Comparison | null; currency: string }) {
  if (!comparison) return null;
  const amount = formatMoneyRound(Math.abs(comparison.delta), currency);
  if (Math.abs(comparison.ratio) < 0.02) {
    return (
      <p className="delta flat">
        <Minus size={18} aria-hidden="true" />
        About the same as {comparison.against}
      </p>
    );
  }
  const up = comparison.delta > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <p className={up ? 'delta up' : 'delta down'}>
      <Icon size={18} aria-hidden="true" />
      {amount} {up ? 'more' : 'less'} than {comparison.against}
    </p>
  );
}

export function BudgetMeter({ budget, currency }: { budget: BudgetStatus; currency: string }) {
  const pct = Math.round(budget.ratio * 100);
  const limit = formatMoneyRound(budget.limit, currency);
  return (
    <div className="meter" data-level={budget.level}>
      <div
        className="meter-track"
        role="meter"
        aria-label="Monthly budget used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, pct)}
        aria-valuetext={`${pct}% of ${limit}`}
      >
        <div className="meter-fill" style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <p className="meter-label">
        {budget.level === 'over' && <CircleAlert size={16} aria-hidden="true" />}
        {budget.level === 'warning' && <TriangleAlert size={16} aria-hidden="true" />}
        {budget.level === 'over'
          ? `Over the ${limit} budget by ${formatMoneyRound(budget.used - budget.limit, currency)}`
          : budget.level === 'warning'
            ? `Close to the limit: ${pct}% of the ${limit} budget used`
            : `${pct}% of the ${limit} budget used`}
      </p>
    </div>
  );
}

/** Spending per day, as a chart or as the table behind it. */
export function DayChart({ summary, today, currency }: { summary: Summary; today: string; currency: string }) {
  const [asTable, setAsTable] = useState(false);
  const isWeek = summary.period.type === 'week';

  const columns = useMemo<Column[]>(
    () =>
      summary.days.map((day, i) => {
        const dayOfMonth = fromISO(day.date).getDate();
        return {
          key: day.date,
          axis: isWeek ? formatWeekdayNarrow(day.date) : dayOfMonth === 1 || dayOfMonth % 7 === 1 ? String(dayOfMonth) : '',
          label: formatShort(day.date),
          value: i < summary.elapsedDays ? day.total : null,
          emphasis: day.date === today,
        };
      }),
    [summary, today, isWeek],
  );

  return (
    <section className="section">
      <div className="section-head">
        <h2>Day by day</h2>
        <button type="button" className="text-btn" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
          {asTable ? 'Show chart' : 'Show table'}
        </button>
      </div>
      {asTable ? (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col" className="num">
                Spent
              </th>
            </tr>
          </thead>
          <tbody>
            {summary.days.slice(0, summary.elapsedDays).map((day) => (
              <tr key={day.date}>
                <td>{formatShort(day.date)}</td>
                <td className="num">{formatMoney(day.total, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ColumnChart columns={columns} currency={currency} description={isWeek ? 'Spending for each day of the week' : 'Spending for each day of the month'} />
      )}
    </section>
  );
}

interface CategoryBarsProps {
  categories: CategoryTotal[];
  currency: string;
  selected?: CategoryId | null;
  onSelect?(id: CategoryId): void;
}

/** Categories ranked by amount, on one baseline. Each bar wears its category's colour, as the dots do everywhere. */
export function CategoryBars({ categories, currency, selected, onSelect }: CategoryBarsProps) {
  const max = Math.max(1, ...categories.map((c) => c.total));
  return (
    <ul>
      {categories.map((c) => {
        const content = (
          <>
            <CategoryDot id={c.id} />
            <span className="ranked-name">{categoryName(c.id)}</span>
            <span className="ranked-share">{Math.round(c.share * 100)}%</span>
            <span className="ranked-amt">{formatMoneyRound(c.total, currency)}</span>
            <span className="ranked-bar" style={{ width: `${(c.total / max) * 100}%`, background: `var(--cat-${c.id})` }} />
          </>
        );
        return (
          <li key={c.id}>
            {onSelect ? (
              <button type="button" className="ranked-row" aria-pressed={selected === c.id} onClick={() => onSelect(c.id)}>
                {content}
              </button>
            ) : (
              <div className="ranked-row">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

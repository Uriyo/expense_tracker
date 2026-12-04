import { categoryName } from './categories';
import {
  formatMonthYear,
  formatPeriodDates,
  formatPeriodName,
  formatShort,
  formatWeekdayLong,
  type Period,
} from './dates';
import { formatMoney, formatMoneyRound } from './money';
import { categoryChanges, summarize, type Summary } from './stats';
import type { Expense, Settings } from './types';

export interface BudgetStatus {
  limit: number;
  used: number;
  /** used / limit */
  ratio: number;
  /** Where the month lands at the current daily rate; only while it is in progress. */
  projected: number | null;
  level: 'ok' | 'warning' | 'over';
}

export interface Comparison {
  /** Positive when more was spent than in the comparison window. */
  delta: number;
  /** delta as a fraction of the comparison total. */
  ratio: number;
  /** "last week", "at this point last week", "November 2026" */
  against: string;
}

export interface Report {
  summary: Summary;
  /** "Week of 30 Nov – 6 Dec" or "December 2026" */
  title: string;
  /** "This week", "Last month", or empty for older periods. */
  nickname: string;
  comparison: Comparison | null;
  budget: BudgetStatus | null;
  insights: string[];
}

export function budgetStatus(summary: Summary, limit: number | null): BudgetStatus | null {
  if (summary.period.type !== 'month' || !limit || limit <= 0) return null;
  const ratio = summary.total / limit;
  const projected =
    summary.isCurrent && summary.elapsedDays > 0 ? (summary.total / summary.elapsedDays) * summary.totalDays : null;
  return {
    limit,
    used: summary.total,
    ratio,
    projected,
    level: ratio >= 1 ? 'over' : ratio >= 0.85 ? 'warning' : 'ok',
  };
}

export function comparisonFor(summary: Summary, today: string, settings: Settings): Comparison | null {
  const base = summary.previous.comparable;
  if (base <= 0) return null;
  const prevName = formatPeriodName(summary.previous.period, today, settings.weekStart).toLowerCase();
  const named = /^(last|this)/.test(prevName)
    ? prevName
    : summary.period.type === 'month'
      ? formatMonthYear(summary.previous.period.start)
      : 'the week before';
  return {
    delta: summary.total - base,
    ratio: (summary.total - base) / base,
    against: summary.isCurrent ? `at this point ${named}` : named,
  };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function buildReport(all: Expense[], period: Period, today: string, settings: Settings): Report {
  const summary = summarize(all, period, today);
  const money = (n: number) => formatMoneyRound(n, settings.currency);
  const comparison = comparisonFor(summary, today, settings);
  const budget = budgetStatus(summary, settings.monthlyBudget);
  const insights: string[] = [];

  if (summary.count > 0) {
    if (comparison) {
      const pct = Math.round(Math.abs(comparison.ratio) * 100);
      if (pct < 2) insights.push(`About the same as ${comparison.against}.`);
      else {
        const more = comparison.delta > 0;
        // Past a few hundred percent the figure stops meaning anything to a reader.
        const scale = pct <= 500 ? `, a ${pct}% ${more ? 'rise' : 'drop'}` : '';
        insights.push(`${money(Math.abs(comparison.delta))} ${more ? 'more' : 'less'} than ${comparison.against}${scale}.`);
      }
    }

    const top = summary.categories[0];
    if (top && summary.categories.length > 1) {
      insights.push(`${categoryName(top.id)} took the largest share: ${money(top.total)}, ${Math.round(top.share * 100)}% of the total.`);
    }

    if (comparison) {
      const mover = categoryChanges(summary, all, today)[0];
      const threshold = Math.max(summary.total, summary.previous.comparable) * 0.1;
      if (mover && Math.abs(mover.delta) >= threshold && Math.abs(mover.delta) >= 1) {
        const verb = mover.delta > 0 ? 'rose' : 'fell';
        insights.push(`${categoryName(mover.id)} ${verb} by ${money(Math.abs(mover.delta))} against ${comparison.against}.`);
      }
    }

    const biggest = summary.biggest[0];
    if (biggest && summary.count > 1) {
      insights.push(`Largest single expense: ${biggest.note}, ${formatMoney(biggest.amount, settings.currency)} on ${formatShort(biggest.date)}.`);
    }

    if (summary.busiestDay && summary.elapsedDays > 1) {
      const day = period.type === 'week' ? formatWeekdayLong(summary.busiestDay.date) : formatShort(summary.busiestDay.date);
      insights.push(`${day} was the most expensive day, at ${money(summary.busiestDay.total)}.`);
    }

    if (summary.noSpendDays > 0) {
      insights.push(`${plural(summary.noSpendDays, 'day', 'days')} with nothing spent.`);
    }

    const frequent = [...summary.topNotes].sort((a, b) => b.count - a.count)[0];
    if (frequent && frequent.count >= 3) {
      insights.push(`${frequent.note} came up ${frequent.count} times, ${money(frequent.total)} in all.`);
    }

    if (budget) {
      const pct = Math.round(budget.ratio * 100);
      if (budget.level === 'over') insights.push(`Over the ${money(budget.limit)} budget by ${money(budget.used - budget.limit)}.`);
      else insights.push(`${pct}% of the ${money(budget.limit)} budget used.`);
      if (budget.projected !== null && budget.level !== 'over') {
        insights.push(`At this pace the month ends near ${money(budget.projected)}.`);
      }
    }
  }

  const name = formatPeriodName(period, today, settings.weekStart);
  return {
    summary,
    title: period.type === 'week' ? `Week of ${formatPeriodDates(period)}` : formatMonthYear(period.start),
    nickname: /^(This|Last)/.test(name) ? name : '',
    comparison,
    budget,
    insights,
  };
}

/** Plain text for sharing or copying. */
export function reportToText(report: Report, settings: Settings): string {
  const { summary } = report;
  const money = (n: number) => formatMoneyRound(n, settings.currency);
  const lines: string[] = [`Daybook: ${report.title}`];
  if (summary.count === 0) {
    lines.push('Nothing was logged in this period.');
    return lines.join('\n');
  }
  lines.push(`Total: ${money(summary.total)} across ${plural(summary.count, 'expense', 'expenses')}`);
  lines.push('');
  for (const c of summary.categories) {
    lines.push(`${categoryName(c.id)}: ${money(c.total)} (${Math.round(c.share * 100)}%)`);
  }
  if (report.insights.length > 0) {
    lines.push('');
    for (const insight of report.insights) lines.push(`- ${insight}`);
  }
  return lines.join('\n');
}

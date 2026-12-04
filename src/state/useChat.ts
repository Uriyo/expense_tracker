import { useCallback, useEffect, useRef, useState } from 'react';
import { HELP_TEXT, INCOME_TEXT, UNKNOWN_TEXT, answerQuery, lastLogged, removedText } from '../lib/answers';
import { periodOf, shiftPeriod } from '../lib/dates';
import { parseMessage, type ParseContext, type Parsed } from '../lib/parser';
import { inRange } from '../lib/stats';
import type { AppData, ChatMessage, Expense, PeriodType } from '../lib/types';
import { newId, useStore } from './store';

interface SendOptions {
  viaVoice?: boolean;
  /** Log the text as an expense even though it reads like income. */
  forceExpense?: boolean;
  /** The reply that offered to log it anyway; the offer is withdrawn once taken. */
  retryOf?: string;
}

export function useChat() {
  const { data, dispatch, today } = useStore();
  const [busy, setBusy] = useState(false);
  // The reply to an awaited Claude call must see the data as it is then, not as it was.
  const latest = useRef({ data, today });
  latest.current = { data, today };

  const respond = useCallback(
    (parsed: Parsed, original: string, via: 'device' | 'claude', notice?: string) => {
      const { data: now } = latest.current;
      const at = Date.now();
      const text = (body: string, extra: Partial<Extract<ChatMessage, { kind: 'text' }>> = {}): ChatMessage => ({
        id: newId(),
        at,
        role: 'app',
        kind: 'text',
        text: notice ? `${body} (${notice})` : body,
        ...extra,
      });

      switch (parsed.kind) {
        case 'expenses': {
          const expenses: Expense[] = parsed.items.map((item, i) => ({ id: newId(), createdAt: at + i, ...item }));
          dispatch({
            type: 'log',
            expenses,
            message: {
              id: newId(),
              at,
              role: 'app',
              kind: 'entries',
              expenseIds: expenses.map((e) => e.id),
              logged: true,
              via,
              notice,
            },
          });
          return;
        }
        case 'query': {
          const { query } = parsed;
          if (query.type === 'report') {
            dispatch({
              type: 'message',
              message: { id: newId(), at, role: 'app', kind: 'report', periodType: query.reportType ?? 'week', start: query.from },
            });
            return;
          }
          const answer = answerQuery(query, now.expenses);
          if (answer.kind === 'entries') {
            dispatch({
              type: 'message',
              message: { id: newId(), at, role: 'app', kind: 'entries', expenseIds: answer.expenseIds, title: answer.title, logged: false },
            });
          } else {
            dispatch({ type: 'message', message: text(answer.text, { amount: answer.amount }) });
          }
          return;
        }
        case 'undo': {
          const removed = lastLogged(now.messages, now.expenses);
          if (removed.length === 0) {
            dispatch({ type: 'message', message: text('Nothing to undo.') });
          } else {
            dispatch({
              type: 'deleteExpenses',
              ids: removed.map((e) => e.id),
              message: text(removedText(removed, now.settings)),
            });
          }
          return;
        }
        case 'help':
          dispatch({ type: 'message', message: text(HELP_TEXT) });
          return;
        case 'income':
          dispatch({ type: 'message', message: text(INCOME_TEXT, { retryAsExpense: original }) });
          return;
        case 'unknown':
          dispatch({ type: 'message', message: text(UNKNOWN_TEXT) });
      }
    },
    [dispatch],
  );

  const send = useCallback(
    async (raw: string, options: SendOptions = {}) => {
      const original = raw.trim();
      if (!original) return;
      const { data: now, today: day } = latest.current;
      const ctx: ParseContext = {
        today: day,
        weekStart: now.settings.weekStart,
        learned: now.learned,
        forceExpense: options.forceExpense,
      };

      if (!options.forceExpense) {
        dispatch({
          type: 'message',
          message: { id: newId(), at: Date.now(), role: 'user', text: original, viaVoice: options.viaVoice },
        });
      }

      if (!now.settings.apiKey || options.forceExpense) {
        if (options.retryOf) dispatch({ type: 'retryUsed', id: options.retryOf });
        respond(parseMessage(original, ctx), original, 'device');
        return;
      }

      setBusy(true);
      try {
        const { parseWithClaude, describeClaudeError } = await import('../lib/claude');
        try {
          respond(await parseWithClaude(original, ctx, now.settings), original, 'claude');
        } catch (error) {
          respond(parseMessage(original, ctx), original, 'device', await describeClaudeError(error));
        }
      } catch {
        // The Claude module itself failed to load (offline on first use).
        respond(parseMessage(original, ctx), original, 'device', 'Claude could not be loaded. Read on this device instead.');
      } finally {
        setBusy(false);
      }
    },
    [dispatch, respond],
  );

  return { send, busy };
}

function lastCompleted(type: PeriodType, data: AppData, today: string) {
  return shiftPeriod(periodOf(type, today, data.settings.weekStart), -1);
}

/**
 * Posts last week's and last month's report into the chat the first time the
 * app is opened after that period closes. Periods with nothing logged are skipped.
 */
export function useAutoReports(): void {
  const { data, dispatch, today } = useStore();
  const { reportMarks, expenses } = data;

  useEffect(() => {
    const marks = { ...reportMarks };
    const messages: ChatMessage[] = [];
    for (const type of ['week', 'month'] as const) {
      const period = lastCompleted(type, data, today);
      if (marks[type] === period.start) continue;
      marks[type] = period.start;
      if (inRange(expenses, period.start, period.end).length > 0) {
        // The id is derived from the period, so two devices that both notice the
        // period closing post the same message and sync merges them into one.
        messages.push({ id: `auto-${type}-${period.start}`, at: Date.now(), role: 'app', kind: 'report', periodType: type, start: period.start, auto: true });
      }
    }
    if (marks.week !== reportMarks.week || marks.month !== reportMarks.month) {
      dispatch({ type: 'reportMarks', marks, messages });
    }
    // Only the date and the week setting decide when a period has closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, data.settings.weekStart]);
}

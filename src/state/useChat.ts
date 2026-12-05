import { useCallback, useEffect, useRef, useState } from 'react';
import { HELP_TEXT, INCOME_TEXT, UNKNOWN_TEXT, answerQuery, lastLogged, removedText } from '../lib/answers';
import { cartToExpenses, type Cart, type CartMode } from '../lib/cart';
import type { ScreenshotRead } from '../lib/gemini';
import type { QuickPick } from '../lib/habits';
import { linesToExpenses, type Statement, type StatementLine } from '../lib/statement';
import { periodOf, shiftPeriod } from '../lib/dates';
import { parseMessage, type ParseContext, type Parsed, type ParsedExpense } from '../lib/parser';
import { MAX_SCREENSHOTS, ScreenshotError, prepareScreenshot } from '../lib/screenshots';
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

/** What the chat is waiting on, if anything. */
export type Busy = false | 'message' | 'screenshot' | 'statement';

/** What reading a statement came to: the statement to check, a locked PDF, or nothing (the reason is in the chat). */
export type StatementOutcome = { statement: Statement } | { locked: true; wrongPassword: boolean } | null;

export function useChat() {
  const { data, dispatch, today } = useStore();
  const [busy, setBusy] = useState<Busy>(false);
  // The reply to an awaited Claude call must see the data as it is then, not as it was.
  const latest = useRef({ data, today });
  latest.current = { data, today };

  const respond = useCallback(
    (parsed: Parsed, original: string, via: 'device' | 'claude' | 'gemini', notice?: string) => {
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

      setBusy('message');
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

  const reply = useCallback(
    (body: string) => dispatch({ type: 'message', message: { id: newId(), at: Date.now(), role: 'app', kind: 'text', text: body } }),
    [dispatch],
  );

  /**
   * Reads screenshots of a cart or order, or of a payment receipt, with
   * Gemini. Resolves to what was read for the person to check, or null when
   * there is nothing to check (the reason is already in the chat). Nothing is
   * logged until `logCart` or `logPayment` is called.
   */
  const readScreenshots = useCallback(
    async (files: File[]): Promise<ScreenshotRead | null> => {
      if (files.length === 0) return null;
      const { data: now, today: day } = latest.current;
      const count = Math.min(files.length, MAX_SCREENSHOTS);
      dispatch({
        type: 'message',
        message: {
          id: newId(),
          at: Date.now(),
          role: 'user',
          text: count === 1 ? 'Screenshot' : `${count} screenshots`,
          screenshots: count,
        },
      });

      const geminiKey = now.settings.geminiKey || __DEFAULT_GEMINI_KEY__;
      if (!geminiKey) {
        reply(
          'Reading screenshots needs a free Gemini API key. Get one at aistudio.google.com/apikey, add it in Settings, then send the screenshot again.',
        );
        return null;
      }
      if (files.length > MAX_SCREENSHOTS) {
        reply(`Only the first ${MAX_SCREENSHOTS} screenshots are read at a time.`);
      }

      setBusy('screenshot');
      try {
        const images = await Promise.all(files.slice(0, MAX_SCREENSHOTS).map(prepareScreenshot));
        const { readScreenshotWithGemini, GeminiError } = await import('../lib/gemini');
        try {
          return await readScreenshotWithGemini(images, { today: day, currency: now.settings.currency }, geminiKey);
        } catch (error) {
          reply(`${error instanceof GeminiError ? error.message : 'Gemini could not read it.'} Nothing was logged.`);
          return null;
        }
      } catch (error) {
        reply(
          error instanceof ScreenshotError
            ? error.message
            : // Offline, or this page is older than the app it came from (a new
              // deploy, or a dev server that restarted): a reload fetches the current one.
              'The screenshot reader could not be loaded. Reload the page (and check you are online), then send it again. Nothing was logged.',
        );
        return null;
      } finally {
        setBusy(false);
      }
    },
    [dispatch, reply],
  );

  /** Logs a checked cart: one entry for the order or one per item, adding up to `total`. */
  const logCart = useCallback(
    (cart: Cart, mode: CartMode, total: number) => {
      const items = cartToExpenses(cart, mode, total);
      if (items.length === 0) return;
      const from = cart.store ? `your ${cart.store} screenshot` : 'your screenshot';
      respond({ kind: 'expenses', items }, '', 'gemini', `Read from ${from}`);
    },
    [respond],
  );

  /** Logs a checked payment receipt as one entry. `app` is where it came from ("CRED"), when known. */
  const logPayment = useCallback(
    (expense: ParsedExpense, app: string) => {
      const from = app ? `your ${app} screenshot` : 'your screenshot';
      respond({ kind: 'expenses', items: [expense] }, '', 'gemini', `Read from ${from}`);
    },
    [respond],
  );

  /** Logs a usual entry in one tap, for today, as if it had been typed. */
  const quickLog = useCallback(
    (pick: QuickPick) => {
      const { today: day } = latest.current;
      dispatch({ type: 'message', message: { id: newId(), at: Date.now(), role: 'user', text: `${pick.note} ${pick.amount}` } });
      respond({ kind: 'expenses', items: [{ ...pick, date: day }] }, '', 'device');
    },
    [dispatch, respond],
  );

  /**
   * Reads a bank or card statement. `password` is given when the person has
   * typed one for a locked PDF; the upload itself was already in the chat then.
   */
  const readStatement = useCallback(
    async (file: File, password?: string): Promise<StatementOutcome> => {
      const { data: now, today: day } = latest.current;
      if (password === undefined) {
        dispatch({ type: 'message', message: { id: newId(), at: Date.now(), role: 'user', text: file.name, statement: true } });
      }
      const geminiKey = now.settings.geminiKey || __DEFAULT_GEMINI_KEY__;
      if (!geminiKey) {
        reply('Reading a statement needs a free Gemini API key. Get one at aistudio.google.com/apikey, add it in Settings, then send it again.');
        return null;
      }
      setBusy('statement');
      try {
        const { readStatementWithGemini, LockedPdfError } = await import('../lib/statementReader');
        const { GeminiError } = await import('../lib/gemini');
        try {
          return { statement: await readStatementWithGemini(file, { today: day, currency: now.settings.currency, password }, geminiKey) };
        } catch (error) {
          if (error instanceof LockedPdfError) return { locked: true, wrongPassword: error.wrongPassword };
          reply(`${error instanceof GeminiError ? error.message : 'Gemini could not read it.'} Nothing was added.`);
          return null;
        }
      } catch {
        reply('The statement reader could not be loaded. Reload the page (and check you are online), then send it again. Nothing was added.');
        return null;
      } finally {
        setBusy(false);
      }
    },
    [dispatch, reply],
  );

  /** Adds the statement lines the person ticked, on their own dates. */
  const logStatement = useCallback(
    (statement: Statement, lines: StatementLine[]) => {
      if (lines.length === 0) return;
      const items = linesToExpenses(lines, latest.current.data.learned);
      respond({ kind: 'expenses', items }, '', 'gemini', `Added from your ${statement.source || 'bank'} statement`);
    },
    [respond],
  );

  return { send, busy, readScreenshots, logCart, logPayment, reply, quickLog, readStatement, logStatement };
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

import { ArrowUp, FileText, ImagePlus, Images, Mic, Plus, Square, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { useSpeech } from '../hooks/useSpeech';
import type { Cart } from '../lib/cart';
import { addMonths, diffDays, formatLong, formatMonth, formatRelativeDay, periodOf, startOfMonth, toISO } from '../lib/dates';
import { formatHour, missedHabits, quickPicks, quietYesterday, type QuickPick } from '../lib/habits';
import { formatMoney, formatMoneyRound } from '../lib/money';
import type { Payment } from '../lib/payment';
import { buildReport } from '../lib/report';
import { isStatementFile, type Statement } from '../lib/statement';
import type { ChatMessage, EntriesMessage, Expense, ReportMessage } from '../lib/types';
import { useStore } from '../state/store';
import { useUI, type ChatRequest } from '../state/ui';
import { useChat } from '../state/useChat';
import { ExpenseRow } from './bits';
import { CartSheet } from './CartSheet';
import { PaymentSheet } from './PaymentSheet';
import { PdfPasswordSheet, StatementSheet } from './StatementSheet';

const SCREENSHOT_TYPES = 'image/*';
const STATEMENT_TYPES = 'application/pdf,.pdf,text/csv,.csv';

/** The time, kept fresh enough for "you usually log lunch by now". */
function useNow(everyMs = 5 * 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, everyMs);
    const whenVisible = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', whenVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', whenVisible);
    };
  }, [everyMs]);
  return now;
}

const NUDGES_KEY = 'daybook.nudges';
type NudgeId = 'missed' | 'yesterday' | 'statement';

/** Which nudges were waved away, and for which day (or month, for the statement). */
function readDismissed(): Partial<Record<NudgeId, string>> {
  try {
    return JSON.parse(localStorage.getItem(NUDGES_KEY) ?? '{}') as Partial<Record<NudgeId, string>>;
  } catch {
    return {};
  }
}

const EXAMPLES = ['Coffee 150 and auto 80', 'Paid 1200 for electricity yesterday', 'How much did I spend this week?'];

interface DayGroup {
  date: string;
  messages: ChatMessage[];
}

function groupByDay(messages: ChatMessage[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const message of messages) {
    const date = toISO(new Date(message.at));
    const last = groups[groups.length - 1];
    if (last && last.date === date) last.messages.push(message);
    else groups.push({ date, messages: [message] });
  }
  return groups;
}

interface ChatViewProps {
  active: boolean;
  /** Something to do on arrival: from a home-screen shortcut, a share, or another tab. */
  request: ChatRequest | null;
  onRequestDone(): void;
}

export function ChatView({ active, request, onRequestDone }: ChatViewProps) {
  const { data, today } = useStore();
  const { send, busy, readScreenshots, logCart, logPayment, reply, quickLog, readStatement, logStatement } = useChat();
  const [draft, setDraft] = useState('');
  const [cart, setCart] = useState<Cart | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [locked, setLocked] = useState<{ file: File; wrong: boolean } | null>(null);
  const [voiceNonce, setVoiceNonce] = useState(0);
  const [askFor, setAskFor] = useState<'screenshot' | null>(null);
  const screenshotPicker = useRef<HTMLInputElement>(null);
  const statementPicker = useRef<HTMLInputElement>(null);
  const now = useNow();

  const onScreenshots = useCallback(
    async (files: File[]) => {
      const read = await readScreenshots(files);
      if (read?.shows === 'cart') setCart(read.cart);
      else if (read?.shows === 'payment') setPayment(read.payment);
    },
    [readScreenshots],
  );

  const openStatement = useCallback(
    async (file: File, password?: string) => {
      setLocked(null);
      const outcome = await readStatement(file, password);
      if (!outcome) return;
      if ('locked' in outcome) setLocked({ file, wrong: outcome.wrongPassword });
      else setStatement(outcome.statement);
    },
    [readStatement],
  );

  /** Screenshots go to the screenshot reader (a cart or a payment); a PDF or CSV is a statement. */
  const onFiles = useCallback(
    (files: File[]) => {
      setAskFor(null);
      const statements = files.filter(isStatementFile);
      if (statements.length > 0) {
        if (statements.length > 1) reply('Only the first statement is read; send the others one at a time.');
        void openStatement(statements[0]);
      } else if (files.length > 0) {
        void onScreenshots(files);
      }
    },
    [onScreenshots, openStatement, reply],
  );

  const closeStatement = useCallback(
    (added: boolean) => {
      setStatement(null);
      if (!added) reply('Nothing was added from the statement.');
      else dismissNudge('statement', today.slice(0, 7));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dismissNudge is stable
    [reply, today],
  );
  const closeScreenshot = useCallback(
    (logged: boolean) => {
      setCart(null);
      setPayment(null);
      if (!logged) reply('Nothing was logged from the screenshot.');
    },
    [reply],
  );
  const thread = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // A request is handled once, when it arrives.
  const handled = useRef<ChatRequest | null>(null);
  useEffect(() => {
    if (!request || handled.current === request) return;
    handled.current = request;
    onRequestDone();
    switch (request.type) {
      case 'files':
        onFiles(request.files);
        break;
      case 'text':
        setDraft(request.text);
        input.current?.focus();
        break;
      case 'speak':
        setVoiceNonce((n) => n + 1);
        break;
      case 'type':
        input.current?.focus();
        break;
      case 'screenshot':
        // A file picker opens only from a tap, so ask for one.
        setAskFor('screenshot');
        break;
    }
  }, [request, onRequestDone, onFiles]);

  // Nudges and one-tap entries, worked out from the book. One nudge shows at a
  // time, the most pressing first: a usual entry missing today, then yesterday
  // left empty, then (early in the month) last month's statement.
  const [dismissed, setDismissed] = useState(readDismissed);
  const dismissNudge = useCallback((id: NudgeId, until: string) => {
    setDismissed((current) => {
      const next = { ...current, [id]: until };
      try {
        localStorage.setItem(NUDGES_KEY, JSON.stringify(next));
      } catch {
        // Private mode: it shows again next time.
      }
      return next;
    });
  }, []);
  const missed = useMemo(
    () => (dismissed.missed === today ? [] : missedHabits(data.expenses, now)),
    [data.expenses, now, dismissed.missed, today],
  );
  const picks = useMemo(
    () => quickPicks(data.expenses, now, 6, missed.map((m) => m.note)),
    [data.expenses, now, missed],
  );
  const askYesterday = dismissed.yesterday !== today && quietYesterday(data.expenses, now);
  const lastMonth = addMonths(startOfMonth(today), -1);
  const askStatement =
    Number(today.slice(8, 10)) <= 7 &&
    dismissed.statement !== today.slice(0, 7) &&
    data.expenses.some((e) => e.date >= lastMonth && e.date < startOfMonth(today));

  const groups = useMemo(() => groupByDay(data.messages), [data.messages]);
  const byId = useMemo(() => new Map(data.expenses.map((e) => [e.id, e])), [data.expenses]);
  const totals = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of data.expenses) map.set(e.date, (map.get(e.date) ?? 0) + e.amount);
    return map;
  }, [data.expenses]);

  // Keep the newest line in view, as a chat does: on every new message, and
  // whenever the keyboard or the tab bar changes the height while already there.
  const pinned = useRef(true);
  useLayoutEffect(() => {
    if (active && thread.current) {
      thread.current.scrollTop = thread.current.scrollHeight;
      pinned.current = true;
    }
  }, [active, data.messages.length, busy]);

  useEffect(() => {
    const el = thread.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section className="chat" hidden={!active} aria-label="Chat">
      <div
        className="thread"
        ref={thread}
        onScroll={(event) => {
          const el = event.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        <div className="page">
          {data.messages.length === 0 && (
            <div className="welcome">
              <h2>What did you spend?</h2>
              <p>
                Type it or say it the way you would tell a friend. Daybook works out the amount, the category and the date. You can
                also send a screenshot of a Zepto or Swiggy cart or of a payment in CRED, Google Pay or PhonePe, or share one to
                Daybook from the app.
              </p>
              <div className="examples">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => {
                      setDraft(example);
                      input.current?.focus();
                    }}
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          )}

          {groups.map((group) => {
            const total = totals.get(group.date) ?? 0;
            return (
              <div key={group.date} role="group" aria-label={formatLong(group.date)}>
                <h2 className="day-head">
                  {formatRelativeDay(group.date, today)}
                  {/* "Today" and "Yesterday" also get the full date beside them. */}
                  {diffDays(today, group.date) <= 1 && <span>{formatLong(group.date)}</span>}
                </h2>
                {group.messages.map((message) => (
                  <Message key={message.id} message={message} byId={byId} dayDate={group.date} onRetry={send} />
                ))}
                {total > 0 && (
                  <div className="row day-total">
                    <div className="what">{group.date === today ? 'Spent today' : `Spent on ${formatRelativeDay(group.date, today)}`}</div>
                    <div className="amt">
                      <span>{formatMoney(total, data.settings.currency)}</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {!busy && missed.length > 0 && (
            <Nudge onDismiss={() => dismissNudge('missed', today)} dismissLabel="Not today">
              <p>
                {missed.length === 1
                  ? `You usually log ${missed[0].note.toLowerCase()} by ${formatHour(missed[0].usualHour)}. Add it?`
                  : 'You usually log these by now. Add them?'}
              </p>
              <PickChips picks={missed} currency={data.settings.currency} onPick={quickLog} />
            </Nudge>
          )}
          {!busy && missed.length === 0 && askYesterday && (
            <Nudge onDismiss={() => dismissNudge('yesterday', today)} dismissLabel="Nothing to add">
              <p>Nothing was logged for yesterday. Anything to add while you remember?</p>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setDraft('yesterday ');
                  input.current?.focus();
                  dismissNudge('yesterday', today);
                }}
              >
                Add for yesterday
              </button>
            </Nudge>
          )}
          {!busy && missed.length === 0 && !askYesterday && askStatement && (
            <Nudge onDismiss={() => dismissNudge('statement', today.slice(0, 7))} dismissLabel="Not this month">
              <p>New month. Catch anything you missed in {formatMonth(lastMonth)} from your bank or card statement (PDF or CSV).</p>
              <button type="button" className="btn" onClick={() => statementPicker.current?.click()}>
                <FileText size={18} aria-hidden="true" /> Choose statement
              </button>
            </Nudge>
          )}

          {busy && (
            <div className="row" role="status">
              <div className="what reply">
                {busy === 'screenshot'
                  ? 'Reading the screenshot…'
                  : busy === 'statement'
                    ? 'Reading the statement. A long one can take a minute…'
                    : 'Reading…'}
              </div>
            </div>
          )}
        </div>
      </div>

      {askFor === 'screenshot' && !busy && (
        <div className="launch-ask">
          <button type="button" className="btn primary" onClick={() => screenshotPicker.current?.click()}>
            <ImagePlus size={18} aria-hidden="true" /> Choose screenshots
          </button>
          <button type="button" className="icon-btn" aria-label="Not now" onClick={() => setAskFor(null)}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      )}

      {!draft.trim() && !busy && picks.length > 0 && (
        <div className="quick-picks" aria-label="Log again in one tap">
          <PickChips picks={picks} currency={data.settings.currency} onPick={quickLog} />
        </div>
      )}

      <Composer
        draft={draft}
        setDraft={setDraft}
        busy={busy !== false}
        inputRef={input}
        voiceNonce={voiceNonce}
        onSend={(text, viaVoice) => void send(text, { viaVoice })}
        onAttach={() => screenshotPicker.current?.click()}
      />

      <FilePicker inputRef={screenshotPicker} accept={SCREENSHOT_TYPES} multiple onFiles={onFiles} />
      <FilePicker inputRef={statementPicker} accept={STATEMENT_TYPES} onFiles={onFiles} />

      {cart && <CartSheet cart={cart} onLog={logCart} onClose={closeScreenshot} />}
      {payment && <PaymentSheet payment={payment} onLog={(expense) => logPayment(expense, payment.app)} onClose={closeScreenshot} />}
      {statement && <StatementSheet statement={statement} onAdd={logStatement} onClose={closeStatement} />}
      {locked && (
        <PdfPasswordSheet
          key={locked.wrong ? 'wrong' : 'first'}
          fileName={locked.file.name}
          wrong={locked.wrong}
          onOpen={(password) => void openStatement(locked.file, password)}
          onClose={() => {
            setLocked(null);
            reply('Nothing was added from the statement.');
          }}
        />
      )}
    </section>
  );
}

interface MessageProps {
  message: ChatMessage;
  byId: Map<string, Expense>;
  dayDate: string;
  onRetry(text: string, options: { forceExpense: boolean; retryOf: string }): void;
}

function Message({ message, byId, dayDate, onRetry }: MessageProps) {
  const { data } = useStore();
  if (message.role === 'user') {
    return (
      <div className="said">
        <p>
          {message.viaVoice && <Mic size={14} aria-label="Spoken" />}
          {message.screenshots !== undefined && <Images size={14} aria-hidden="true" />}
          {message.statement && <FileText size={14} aria-label="Statement" />}
          {message.text}
        </p>
      </div>
    );
  }
  if (message.kind === 'entries') return <Entries message={message} byId={byId} dayDate={dayDate} />;
  if (message.kind === 'report') return <ReportSlip message={message} />;
  return (
    <div className="row">
      <div className="what reply">
        {message.text}
        {message.retryAsExpense && (
          <div>
            <button type="button" className="link" onClick={() => onRetry(message.retryAsExpense!, { forceExpense: true, retryOf: message.id })}>
              Log it as an expense
            </button>
          </div>
        )}
      </div>
      {message.amount !== undefined && <div className="amt">{formatMoney(message.amount, data.settings.currency)}</div>}
    </div>
  );
}

function Entries({ message, byId, dayDate }: { message: EntriesMessage; byId: Map<string, Expense>; dayDate: string }) {
  const { data, today } = useStore();
  const ui = useUI();
  const rows = message.expenseIds.map((id) => byId.get(id)).filter((e): e is Expense => e !== undefined);
  const removed = message.expenseIds.length - rows.length;
  return (
    <div>
      {message.title && (
        <div className="row">
          <div className="what entries-title">{message.title}</div>
        </div>
      )}
      {rows.map((expense) => (
        <ExpenseRow
          key={expense.id}
          expense={expense}
          currency={data.settings.currency}
          today={today}
          contextDate={message.logged ? dayDate : undefined}
          onOpen={ui.openExpense}
        />
      ))}
      {removed > 0 && (
        <div className="row">
          <div className="what reply fine">{removed === 1 ? '1 entry removed' : `${removed} entries removed`}</div>
        </div>
      )}
      {message.notice && (
        <div className="row">
          <div className="what reply fine">{message.notice}</div>
        </div>
      )}
    </div>
  );
}

function ReportSlip({ message }: { message: ReportMessage }) {
  const { data, today } = useStore();
  const ui = useUI();
  const period = useMemo(
    () => periodOf(message.periodType, message.start, data.settings.weekStart),
    [message.periodType, message.start, data.settings.weekStart],
  );
  const report = useMemo(() => buildReport(data.expenses, period, today, data.settings), [data.expenses, period, today, data.settings]);
  const { summary } = report;
  return (
    <div className="slip">
      <h3>{report.title}</h3>
      {message.auto && <div className="slip-sub">{period.type === 'week' ? 'Your week has closed' : 'Your month has closed'}</div>}
      {summary.count === 0 ? (
        <p>Nothing was logged in this period.</p>
      ) : (
        <>
          <div className="slip-total">{formatMoneyRound(summary.total, data.settings.currency)}</div>
          {report.insights.slice(0, 2).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </>
      )}
      <button type="button" className="btn" onClick={() => ui.openReport(period)}>
        Open the report
      </button>
    </div>
  );
}

interface ComposerProps {
  draft: string;
  setDraft(text: string): void;
  busy: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** Goes up by one when listening should start on its own (the "Speak" shortcut). */
  voiceNonce: number;
  onSend(text: string, viaVoice: boolean): void;
  onAttach(): void;
}

function Composer({ draft, setDraft, busy, inputRef, voiceNonce, onSend, onAttach }: ComposerProps) {
  const { data } = useStore();
  const speech = useSpeech(data.settings.voiceLang);
  const typedBefore = useRef('');
  const spoken = useRef(false);

  // Grow with the text, up to a few lines.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = '48px';
    el.style.height = `${Math.min(el.scrollHeight + 2, 124)}px`;
  }, [draft, inputRef]);

  const submit = () => {
    if (!draft.trim() || busy) return;
    speech.stop();
    onSend(draft, spoken.current);
    spoken.current = false;
    setDraft('');
  };

  const toggleMic = () => {
    if (speech.listening) {
      speech.stop();
      return;
    }
    typedBefore.current = draft.trim();
    speech.start((transcript) => {
      spoken.current = true;
      setDraft([typedBefore.current, transcript].filter(Boolean).join(' '));
    });
  };

  // Opened from the "Speak" shortcut: start listening straight away.
  const startedFor = useRef(0);
  useEffect(() => {
    if (voiceNonce === 0 || startedFor.current === voiceNonce || !speech.supported) return;
    startedFor.current = voiceNonce;
    if (!speech.listening) toggleMic();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when asked again
  }, [voiceNonce]);

  // Keep the keyboard up when a button beside the field is tapped.
  const keepFocus = (event: MouseEvent) => event.preventDefault();

  return (
    <div className="composer">
      {speech.listening && (
        <p className="composer-note listening-note" role="status">
          Listening. Say what you spent, then check it before sending.
        </p>
      )}
      {speech.error && !speech.listening && (
        <p className="composer-note" role="alert">
          {speech.error}
        </p>
      )}
      <div className="composer-row">
        <div className="composer-field">
          <button
            type="button"
            className="icon-btn attach"
            aria-label="Read a cart or payment screenshot"
            disabled={busy}
            onClick={onAttach}
          >
            <ImagePlus size={21} aria-hidden="true" />
          </button>
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            placeholder="Coffee 150, auto 80…"
            aria-label="What did you spend?"
            enterKeyHint="send"
            autoCapitalize="sentences"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
          />
        </div>
        {/* One button beside the field: speak while it is empty (or while listening), send once there is something to send. */}
        {speech.supported && (speech.listening || !draft.trim()) ? (
          <button
            type="button"
            className="icon-btn mic"
            aria-pressed={speech.listening}
            aria-label={speech.listening ? 'Stop listening' : 'Speak an expense'}
            onMouseDown={keepFocus}
            onClick={toggleMic}
          >
            {speech.listening ? <Square size={18} fill="currentColor" aria-hidden="true" /> : <Mic size={22} aria-hidden="true" />}
          </button>
        ) : (
          <button
            type="button"
            className="icon-btn send"
            aria-label="Log it"
            disabled={!draft.trim() || busy}
            onMouseDown={keepFocus}
            onClick={submit}
          >
            <ArrowUp size={22} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

function FilePicker({
  inputRef,
  accept,
  multiple,
  onFiles,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  accept: string;
  multiple?: boolean;
  onFiles(files: File[]): void;
}) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept={accept}
      multiple={multiple}
      hidden
      onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        // Clear it so picking the same file again still fires.
        event.target.value = '';
        if (files.length > 0) onFiles(files);
      }}
    />
  );
}

/** Usual entries, each logged for today in one tap. */
function PickChips({ picks, currency, onPick }: { picks: QuickPick[]; currency: string; onPick(pick: QuickPick): void }) {
  return (
    <div className="pick-chips">
      {picks.map((pick) => (
        <button
          key={`${pick.note}-${pick.amount}`}
          type="button"
          className="pick-chip"
          aria-label={`Log ${pick.note}, ${formatMoney(pick.amount, currency)}, for today`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(pick)}
        >
          <Plus size={14} aria-hidden="true" />
          {pick.note} <span>{formatMoney(pick.amount, currency)}</span>
        </button>
      ))}
    </div>
  );
}

function Nudge({ children, onDismiss, dismissLabel }: { children: ReactNode; onDismiss(): void; dismissLabel: string }) {
  return (
    <div className="nudge" role="note">
      {children}
      <button type="button" className="link nudge-dismiss" onClick={onDismiss}>
        {dismissLabel}
      </button>
    </div>
  );
}

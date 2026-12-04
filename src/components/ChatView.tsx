import { ArrowUp, ImagePlus, Images, Mic, Square } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { useSpeech } from '../hooks/useSpeech';
import type { Cart } from '../lib/cart';
import { diffDays, formatLong, formatRelativeDay, periodOf, toISO } from '../lib/dates';
import { formatMoney, formatMoneyRound } from '../lib/money';
import { buildReport } from '../lib/report';
import type { ChatMessage, EntriesMessage, Expense, ReportMessage } from '../lib/types';
import { useStore } from '../state/store';
import { useUI } from '../state/ui';
import { useChat } from '../state/useChat';
import { ExpenseRow } from './bits';
import { CartSheet } from './CartSheet';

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

export function ChatView({ active }: { active: boolean }) {
  const { data, today } = useStore();
  const { send, busy, readScreenshots, logCart, reply } = useChat();
  const [draft, setDraft] = useState('');
  const [cart, setCart] = useState<Cart | null>(null);

  const onScreenshots = useCallback(
    async (files: File[]) => {
      const read = await readScreenshots(files);
      if (read) setCart(read);
    },
    [readScreenshots],
  );
  const closeCart = useCallback(
    (logged: boolean) => {
      setCart(null);
      if (!logged) reply('Nothing was logged from the screenshot.');
    },
    [reply],
  );
  const thread = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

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
                also send a screenshot of a Zepto or Swiggy cart.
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

          {busy && (
            <div className="row" role="status">
              <div className="what reply">{busy === 'screenshot' ? 'Reading the screenshot…' : 'Reading…'}</div>
            </div>
          )}
        </div>
      </div>

      <Composer
        draft={draft}
        setDraft={setDraft}
        busy={busy !== false}
        inputRef={input}
        onSend={(text, viaVoice) => void send(text, { viaVoice })}
        onScreenshots={(files) => void onScreenshots(files)}
      />

      {cart && <CartSheet cart={cart} onLog={logCart} onClose={closeCart} />}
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
  onSend(text: string, viaVoice: boolean): void;
  onScreenshots(files: File[]): void;
}

function Composer({ draft, setDraft, busy, inputRef, onSend, onScreenshots }: ComposerProps) {
  const { data } = useStore();
  const speech = useSpeech(data.settings.voiceLang);
  const picker = useRef<HTMLInputElement>(null);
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
        {speech.supported && (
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
        )}
        <button
          type="button"
          className="icon-btn attach"
          aria-label="Read a cart screenshot"
          disabled={busy}
          onClick={() => picker.current?.click()}
        >
          <ImagePlus size={22} aria-hidden="true" />
        </button>
        <input
          ref={picker}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            // Clear it so picking the same screenshot again still fires.
            event.target.value = '';
            if (files.length > 0) onScreenshots(files);
          }}
        />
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
      </div>
    </div>
  );
}

import { useId, useMemo, useState, type FormEvent } from 'react';
import { categoryName } from '../lib/categories';
import { formatShort } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { KIND_LABELS, addByDefault, checkStatement, type CheckedLine, type Statement, type StatementLine } from '../lib/statement';
import { useStore } from '../state/store';
import { CategoryDot } from './bits';
import { Sheet } from './Sheet';

interface StatementSheetProps {
  statement: Statement;
  onAdd(statement: Statement, lines: StatementLine[]): void;
  /** `added` is false when the sheet was closed without adding anything. */
  onClose(added: boolean): void;
}

/**
 * The payments read from a statement, checked against the book: the ones not
 * logged yet are ticked to add; the ones already there are listed apart.
 */
export function StatementSheet({ statement, onAdd, onClose }: StatementSheetProps) {
  const { data } = useStore();
  const money = (n: number) => formatMoney(n, data.settings.currency);
  // Checked once, against the book as it was when the statement arrived.
  const [checked] = useState(() => checkStatement(statement.lines, data.expenses));
  const [ticked, setTicked] = useState(() => new Set(checked.filter(addByDefault).map((c) => c.line.id)));
  const formId = useId();

  const fresh = checked.filter((c) => c.logged === null);
  const already = checked.filter((c) => c.logged !== null);
  const chosen = fresh.filter((c) => ticked.has(c.line.id)).map((c) => c.line);
  const chosenTotal = useMemo(() => chosen.reduce((total, line) => total + line.amount, 0), [chosen]);

  const toggle = (id: string) =>
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allTicked = fresh.length > 0 && fresh.every((c) => ticked.has(c.line.id));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (chosen.length === 0) return;
    onAdd(statement, chosen);
    onClose(true);
  };

  const row = ({ line, logged }: CheckedLine) => {
    const tag = line.kind !== 'spend' ? KIND_LABELS[line.kind] : null;
    const body = (
      <>
        <CategoryDot id={line.category} />
        <span className="cart-name">
          {line.name}
          <span className="cart-meta">
            {formatShort(line.date)}, {tag ?? categoryName(line.category)}
            {logged && `, logged as “${logged.length === 1 ? logged[0].note : `${logged.length} entries`}”`}
          </span>
        </span>
        <span className="statement-amount">{money(line.amount)}</span>
      </>
    );
    if (logged) {
      return (
        <li key={line.id} className="cart-line statement-line" data-logged="">
          {body}
        </li>
      );
    }
    return (
      <li key={line.id} className="cart-line statement-line">
        <label>
          <input type="checkbox" checked={ticked.has(line.id)} onChange={() => toggle(line.id)} />
          {body}
        </label>
      </li>
    );
  };

  const source = statement.source ? `${statement.source} statement` : 'Statement';
  return (
    <Sheet
      title={source}
      onClose={() => onClose(false)}
      footer={
        <>
          <button type="button" className="btn" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn primary" disabled={chosen.length === 0}>
            {chosen.length === 0 ? 'Add' : `Add ${chosen.length} · ${money(chosenTotal)}`}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit}>
        <p className="field-help cart-lead">
          {checked.length === 1 ? '1 payment out' : `${checked.length} payments out`}
          {already.length > 0 ? `, ${already.length} already in Daybook` : ''}. Tick what to add; each goes on its own date.
          Transfers, cash withdrawals, card bills and investments are left unticked.
        </p>

        {fresh.length > 0 ? (
          <div className="field">
            <div className="statement-head">
              <span className="field-label">Not in Daybook yet</span>
              <button
                type="button"
                className="link"
                onClick={() => setTicked(allTicked ? new Set() : new Set(fresh.map((c) => c.line.id)))}
              >
                {allTicked ? 'Untick all' : 'Tick all'}
              </button>
            </div>
            <ul className="cart-lines">{fresh.map(row)}</ul>
          </div>
        ) : (
          <p className="field">Everything on this statement is already in Daybook.</p>
        )}

        {already.length > 0 && (
          <details className="field statement-already">
            <summary className="field-label">Already in Daybook ({already.length})</summary>
            <ul className="cart-lines">{already.map(row)}</ul>
          </details>
        )}
      </form>
    </Sheet>
  );
}

/** Asks for the password of a locked statement PDF. It is used on this device only and not kept. */
export function PdfPasswordSheet({
  fileName,
  wrong,
  onOpen,
  onClose,
}: {
  fileName: string;
  wrong: boolean;
  onOpen(password: string): void;
  onClose(): void;
}) {
  const [password, setPassword] = useState('');
  const formId = useId();
  return (
    <Sheet
      title="Locked PDF"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn primary" disabled={!password}>
            Open
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (password) onOpen(password);
        }}
      >
        <p className="field-help cart-lead">
          “{fileName}” needs its password, the one your bank told you (often part of your name and date of birth, or your
          customer ID). It is opened on this phone; the password is not sent or kept.
        </p>
        <label className="field">
          <span>Password</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={wrong}
            aria-describedby={wrong ? `${formId}-error` : undefined}
          />
          {wrong && (
            <p className="field-error" id={`${formId}-error`} role="alert">
              That password did not open it. Check it and try again.
            </p>
          )}
        </label>
      </form>
    </Sheet>
  );
}

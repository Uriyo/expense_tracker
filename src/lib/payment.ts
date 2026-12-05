import { checkStatement, type LineKind } from './statement';
import type { CategoryId, Expense, PaymentMethod } from './types';

/**
 * A payment read from a receipt or transaction screenshot (CRED, Google Pay,
 * PhonePe, Paytm, a bank's app), before anything is logged. The person checks
 * it in a sheet, then it becomes one expense.
 */
export interface Payment {
  /** The app the receipt is from ("CRED", "Google Pay"). Empty when unknown. */
  app: string;
  /** Who was paid, cleaned up ("Ramesh Kumar", "Swiggy", "HDFC credit card"). */
  payee: string;
  amount: number;
  /** YYYY-MM-DD: when it was paid, or today when the screenshot does not say. */
  date: string;
  /** Spending, or money that only moved (a card bill, own account, investment). */
  kind: LineKind;
  category: CategoryId;
  method?: PaymentMethod;
}

/** Why a payment that is not spending is usually better left out of the book. */
export const KIND_NOTES: Record<Exclude<LineKind, 'spend'>, string> = {
  card_bill:
    'This is a credit card bill payment. If you log what you buy on the card as you go, logging the bill as well counts that spending twice.',
  transfer: 'This looks like money moved to your own account or wallet, which is not spending.',
  cash: 'This is a cash withdrawal. Log what the cash is spent on instead, so it is not counted twice.',
  investment: 'This looks like an investment or a deposit, which is not spending.',
};

/** What is already in the book for this payment (typed in when it was paid, say), or null. */
export function findLogged(payment: Payment, expenses: Expense[]): Expense[] | null {
  const [checked] = checkStatement(
    [{ id: 'payment', date: payment.date, name: payment.payee, amount: payment.amount, kind: payment.kind, category: payment.category }],
    expenses,
  );
  return checked.logged;
}

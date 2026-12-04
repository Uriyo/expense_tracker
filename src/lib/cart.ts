import { classify } from './categories';
import type { ParsedExpense } from './parser';
import type { CategoryId } from './types';

/**
 * A shopping cart or order read from a screenshot (Zepto, Swiggy, Instamart,
 * Blinkit and the like), before anything is logged. The person checks it in a
 * sheet, then it becomes one expense for the order or one per item.
 */

export interface CartItem {
  id: string;
  name: string;
  quantity: number;
  /** What this line costs in all (price × quantity, after any item discount). */
  amount: number;
  category: CategoryId;
}

export interface CartCharge {
  label: string;
  amount: number;
}

export interface Cart {
  /** The app or shop, e.g. "Zepto", "Swiggy", "Swiggy Instamart". Empty when unknown. */
  store: string;
  /** YYYY-MM-DD: the order date when the screenshot shows one, otherwise today. */
  date: string;
  items: CartItem[];
  /** Delivery, handling, platform and small-cart fees, taxes, tips, donations. */
  charges: CartCharge[];
  /** Order-level savings (coupons) not already taken off the item amounts. */
  savings: number;
  /** The amount to pay as the screenshot shows it; 0 when it is not visible. */
  total: number;
}

export type CartMode = 'order' | 'items';

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function sum(values: number[]): number {
  return round2(values.reduce((a, b) => a + b, 0));
}

/** What the lines of the bill add up to: items plus charges, less savings. */
export function linesTotal(cart: Pick<Cart, 'items' | 'charges' | 'savings'>): number {
  return round2(sum(cart.items.map((i) => i.amount)) + sum(cart.charges.map((c) => c.amount)) - cart.savings);
}

/** The total to log: the one on the screen, or the lines' sum when none was visible. */
export function payable(cart: Cart): number {
  return cart.total > 0 ? cart.total : Math.max(0, linesTotal(cart));
}

/**
 * The category holding the most money among the items. With no items, the
 * store decides ("Swiggy" is food, "Zepto" and "Swiggy Instamart" groceries).
 */
export function mainCategory(cart: Pick<Cart, 'items' | 'store'>): CategoryId {
  const totals = new Map<CategoryId, number>();
  for (const item of cart.items) totals.set(item.category, (totals.get(item.category) ?? 0) + item.amount);
  const byStore = classify(cart.store);
  let best: CategoryId = byStore === 'other' ? 'groceries' : byStore;
  let bestAmount = -1;
  for (const [id, amount] of totals) {
    if (amount > bestAmount) {
      best = id;
      bestAmount = amount;
    }
  }
  return best;
}

/**
 * One entry per item is the better default when the cart spans categories
 * (snacks, shampoo and a charger), since the dashboard can then file each part
 * where it belongs. A cart that sits in one category reads better as one line.
 */
export function defaultMode(cart: Cart): CartMode {
  return new Set(cart.items.map((i) => i.category)).size > 1 ? 'items' : 'order';
}

function storeLabel(cart: Cart): string {
  return cart.store.trim() || 'Cart';
}

/**
 * The expenses to log. Either way they add up exactly to `total` (normally the
 * amount the screenshot says was paid):
 * - "order": one entry for the whole order, filed under the cart's main category.
 * - "items": one entry per item, plus one for fees and taxes. Whatever the
 *   lines and the total disagree by (usually coupon savings) is shared across
 *   the items in proportion to their amounts, so no entry is ever negative.
 */
export function cartToExpenses(cart: Cart, mode: CartMode, total: number): ParsedExpense[] {
  const date = cart.date;
  const store = storeLabel(cart);
  const target = round2(total);
  if (!(target > 0)) return [];

  if (mode === 'order' || cart.items.length === 0) {
    const count = sum(cart.items.map((i) => i.quantity));
    const note = cart.items.length === 0 ? `${store} order` : `${store} order, ${count} ${count === 1 ? 'item' : 'items'}`;
    return [{ amount: target, note: note.slice(0, 60), category: mainCategory(cart), date }];
  }

  const itemsSum = sum(cart.items.map((i) => i.amount));
  let fees = sum(cart.charges.map((c) => c.amount));
  // Positive: the items must come down by this much (savings). Negative: the
  // screen's total is higher than the lines, so the difference goes with the fees.
  let adjust = round2(itemsSum + fees - target);
  if (adjust < 0) {
    fees = round2(fees - adjust);
    adjust = 0;
  }
  // Savings larger than the items themselves come off the fees next.
  if (adjust > itemsSum) {
    fees = round2(Math.max(0, fees - (adjust - itemsSum)));
    adjust = itemsSum;
  }

  const amounts = cart.items.map((item) => round2(item.amount - (itemsSum > 0 ? (adjust * item.amount) / itemsSum : 0)));
  // Rounding can leave a few paise over or under; settle them on the largest item.
  const drift = round2(target - fees - sum(amounts));
  if (drift !== 0 && amounts.length > 0) {
    const largest = amounts.indexOf(Math.max(...amounts));
    amounts[largest] = round2(amounts[largest] + drift);
  }

  const out: ParsedExpense[] = [];
  cart.items.forEach((item, i) => {
    if (!(amounts[i] > 0)) return;
    const name = item.quantity > 1 ? `${item.name} ×${item.quantity}` : item.name;
    out.push({ amount: amounts[i], note: name.slice(0, 60), category: item.category, date });
  });
  if (fees > 0) {
    out.push({ amount: fees, note: `${store} fees and taxes`.slice(0, 60), category: mainCategory(cart), date });
  }
  return out;
}

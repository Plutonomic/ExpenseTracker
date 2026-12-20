/**
 * Posting rules: turn a transaction into legs, and classify transactions for
 * reports. Pure functions, no database access.
 *
 * Invariants:
 *  - transfer / reallocation legs sum to 0: they never change totals
 *  - only income, expense and refund count in income/expense reports
 *  - a credit-card bill payment is a transfer INTO the card account, so a card
 *    purchase is counted as an expense exactly once
 */
import type { Leg, Txn, TxnType } from './types';

export class ValidationError extends Error {}

export function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new ValidationError(msg);
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isISODate = (s: string) => DATE_RE.test(s) && !Number.isNaN(Date.parse(s));

const isPos = (n: number) => Number.isInteger(n) && n > 0;

/** Shape-level validation (no lookups). Lookups happen in the repository. */
export function validateShape(t: Txn) {
  check(isISODate(t.date), `Invalid date "${t.date}"`);
  switch (t.type) {
    case 'adjustment':
    case 'opening':
      check(Number.isInteger(t.amount) && t.amount !== 0, 'Amount must be a non-zero number of paise');
      break;
    default:
      check(isPos(t.amount), 'Amount must be a positive number of paise');
  }
  if (t.type === 'expense') check(t.category, 'Category is required');
  if (t.type === 'transfer') check(t.fromAccountId !== t.toAccountId, 'Choose two different accounts');
  if (t.type === 'reallocation') check(t.fromOwnerId !== t.toOwnerId, 'Choose two different owners');
}

/**
 * Legs for a transaction. For refunds, `accountId` / `ownerId` must already be
 * resolved (the repository copies them from the original expense).
 */
export function legsFor(t: Txn, newId: () => string): Leg[] {
  const leg = (accountId: string, ownerId: string, amount: number): Leg =>
    ({ id: newId(), txId: t.id, accountId, ownerId, amount, date: t.date });

  switch (t.type) {
    case 'income':
      return [leg(t.accountId, t.ownerId, t.amount)];
    case 'expense':
      return [leg(t.accountId, t.ownerId, -t.amount)];
    case 'refund':
      check(t.accountId && t.ownerId, 'Refund account/owner not resolved');
      return [leg(t.accountId, t.ownerId, t.amount)];
    case 'transfer':
      return [leg(t.fromAccountId, t.ownerId, -t.amount), leg(t.toAccountId, t.ownerId, t.amount)];
    case 'reallocation':
      return [leg(t.accountId, t.fromOwnerId, -t.amount), leg(t.accountId, t.toOwnerId, t.amount)];
    case 'adjustment':
    case 'opening':
      return [leg(t.accountId, t.ownerId, t.amount)];
  }
}

/** Types that count in income/expense reports. */
export const REPORTABLE: ReadonlySet<TxnType> = new Set(['income', 'expense', 'refund']);

/**
 * Signed effect on the income/expense report for the txn's owner:
 * income → +income, expense → +expense, refund → −expense. Others → 0.
 */
export function reportEffect(t: Txn): { income: number; expense: number } {
  switch (t.type) {
    case 'income': return { income: t.amount, expense: 0 };
    case 'expense': return { income: 0, expense: t.amount };
    case 'refund': return { income: 0, expense: -t.amount };
    default: return { income: 0, expense: 0 };
  }
}

/** All account IDs a transaction touches (for validation). */
export function accountsOf(t: Txn): string[] {
  switch (t.type) {
    case 'transfer': return [t.fromAccountId, t.toAccountId];
    default: return t.accountId ? [t.accountId] : [];
  }
}

/** All owner IDs a transaction touches (for validation). */
export function ownersOf(t: Txn): string[] {
  switch (t.type) {
    case 'reallocation': return [t.fromOwnerId, t.toOwnerId];
    default: return t.ownerId ? [t.ownerId] : [];
  }
}

// ------------------------------------------------------------ credit card maths

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Most recent statement date on or before `today`. */
export function lastStatementDate(today: string, statementDay: number): string {
  const [y, m, d] = today.split('-').map(Number);
  const day = Math.min(Math.max(statementDay, 1), 28);
  const date = d >= day ? new Date(y, m - 1, day) : new Date(y, m - 2, day);
  return iso(date);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return iso(new Date(y, m - 1, d + days));
}

/** The calendar day before `date`. */
export function dayBefore(date: string): string {
  return addDays(date, -1);
}

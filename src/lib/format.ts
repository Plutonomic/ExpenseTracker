import type { Account, AccountType, ISODate, OwnerKind, Txn, TxnType } from '../db';

export const todayISO = (): ISODate => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const monthStart = (d: ISODate) => `${d.slice(0, 7)}-01`;
export const monthEnd = (d: ISODate) => {
  const [y, m] = d.split('-').map(Number);
  return `${d.slice(0, 7)}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
};

const dayFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const longFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const parse = (d: ISODate) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd); };

export function dayLabel(d: ISODate): string {
  const t = todayISO();
  if (d === t) return 'Today';
  const y = parse(t); y.setDate(y.getDate() - 1);
  if (parse(d).getTime() === y.getTime()) return 'Yesterday';
  return dayFmt.format(parse(d));
}
export const longDate = (d: ISODate) => longFmt.format(parse(d));

export const TXN_LABEL: Record<TxnType, string> = {
  income: 'Income', expense: 'Expense', transfer: 'Transfer', refund: 'Refund',
  reallocation: 'Owner move', adjustment: 'Adjustment', opening: 'Opening balance',
};

export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  savings: 'Savings', current: 'Current', cash: 'Cash', credit_card: 'Credit card', wallet: 'Wallet', other: 'Other',
};

export const OWNER_KIND_LABEL: Record<OwnerKind, string> = {
  personal: 'Personal', family: 'Family', business: 'Business', shared: 'Shared', other: 'Other',
};

/** Signed effect of a transaction on one account (for account history). */
export function effectOn(t: Txn, accountId: string): number {
  switch (t.type) {
    case 'transfer': return t.fromAccountId === accountId ? -t.amount : t.toAccountId === accountId ? t.amount : 0;
    case 'expense': return -t.amount;
    case 'reallocation': return 0;
    default: return t.amount; // income, refund, adjustment(signed), opening(signed)
  }
}

/** Overall direction for list display. */
export function direction(t: Txn): 'in' | 'out' | 'neutral' {
  switch (t.type) {
    case 'income': case 'refund': return 'in';
    case 'expense': return 'out';
    case 'adjustment': case 'opening': return t.amount >= 0 ? 'in' : 'out';
    default: return 'neutral';
  }
}

export const isLiability = (a?: Account) => a?.type === 'credit_card';

/** Move a `YYYY-MM` month by `delta` months. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const monthFmt = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' });
const monthShort = new Intl.DateTimeFormat('en-IN', { month: 'short' });
/** "Dec 2026" */
export const monthLabel = (month: string) => monthFmt.format(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1));
/** "Dec" */
export const monthShortLabel = (month: string) => monthShort.format(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1));

/** ISO date `days` after `date` (negative goes back). */
export function addDaysISO(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const x = new Date(y, m - 1, d + days);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

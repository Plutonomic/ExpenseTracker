/** ISO calendar date, `YYYY-MM-DD` (local, no time zone). */
export type ISODate = string;
/** Money in integer paise (₹1 = 100) — never floats. */
export type Paise = number;

export type CategoryType = 'Essential' | 'Non-Essential' | 'Investment';
export type ListKind = 'paymentMethod' | 'account' | 'incomeSource';

interface Stamped {
  id: string;
  createdAt: number;
  updatedAt: number;
}

export interface Expense extends Stamped {
  date: ISODate;
  description: string;
  category: string;
  paymentMethod: string;
  amount: Paise;
  account: string;
  notes: string;
  receiptPath?: string;
  recurringId?: string;
}

export interface Income extends Stamped {
  date: ISODate;
  source: string;
  description: string;
  amount: Paise;
  account: string;
  notes: string;
}

export interface Category {
  name: string;
  type: CategoryType;
  color: string;
  order: number;
  archived: boolean;
}

export interface ListItem {
  kind: ListKind;
  name: string;
  order: number;
  archived: boolean;
}

export interface Budget {
  category: string;
  monthly: Paise;
}

export interface Settings {
  highValueThreshold: Paise;
  nearLimitPct: number;
  theme: 'system' | 'dark' | 'light';
  lockEnabled: boolean;
  lastBackupAt: number | null;
}

export type NewExpense = Omit<Expense, keyof Stamped> & { id?: string };
export type NewIncome = Omit<Income, keyof Stamped> & { id?: string };

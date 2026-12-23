import type { Rule } from './recurrence';

/** ISO calendar date, `YYYY-MM-DD` (local, no time zone). */
export type ISODate = string;
/** Money in integer paise (₹1 = 100). Never floats. */
export type Paise = number;

export type CategoryType = 'Essential' | 'Non-Essential' | 'Investment';
export type CategoryScope = 'personal' | 'business';
export type ListKind = 'paymentMethod' | 'incomeSource';

// ------------------------------------------------------------ owners & accounts

export type OwnerKind = 'personal' | 'family' | 'business' | 'shared' | 'other';

/** Who the money belongs to, independent of which account holds it. */
export interface Owner {
  id: string;
  name: string;
  kind: OwnerKind;
  color: string;
  order: number;
  archived: boolean;
}

export type AccountType = 'savings' | 'current' | 'cash' | 'credit_card' | 'wallet' | 'other';

export interface CardInfo {
  limit: Paise;
  /** Day of month the statement is generated (1–28). */
  statementDay: number;
  /** Days after the statement date that payment is due. */
  dueDays: number;
}

export interface Account {
  id: string;
  name: string;
  institution: string;
  type: AccountType;
  /** Person/entity whose name the account is in. Not the money owner. */
  holderOwnerId: string;
  /** Owner pre-selected when entering a transaction on this account. */
  defaultOwnerId: string;
  status: 'active' | 'archived';
  description: string;
  order: number;
  card?: CardInfo;
}

// ------------------------------------------------------------ ledger

export type TxnType =
  | 'income' | 'expense' | 'transfer' | 'refund' | 'reallocation' | 'adjustment' | 'opening';

interface Common {
  date: ISODate;
  description: string;
  notes: string;
  paymentMethod?: string;
  /** Bank/UPI reference; unique when present. */
  reference?: string;
  /** Set on entries posted by a recurring schedule. */
  recurringId?: string;
}

/** What the user enters. Legs (the money movements) are derived from it. */
export type TxnInput =
  | (Common & { type: 'income'; accountId: string; ownerId: string; amount: Paise; source: string; category?: string })
  | (Common & { type: 'expense'; accountId: string; ownerId: string; amount: Paise; category: string; receiptPath?: string })
  | (Common & { type: 'transfer'; fromAccountId: string; toAccountId: string; ownerId: string; amount: Paise })
  | (Common & { type: 'refund'; refundOf: string; amount: Paise; accountId?: string })
  | (Common & { type: 'reallocation'; accountId: string; fromOwnerId: string; toOwnerId: string; amount: Paise; isLoan: boolean })
  /** Signed amount: + adds money, − removes it. */
  | (Common & { type: 'adjustment'; accountId: string; ownerId: string; amount: Paise })
  | (Common & { type: 'opening'; accountId: string; ownerId: string; amount: Paise });

export type Txn = TxnInput & {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** Refunds: resolved from the original expense at save time. */
  accountId?: string;
  ownerId?: string;
  category?: string;
};

/** One money movement in one (account, owner) bucket. + in, − out. */
export interface Leg {
  id: string;
  txId: string;
  accountId: string;
  ownerId: string;
  amount: Paise;
  date: ISODate;
}

// ------------------------------------------------------------ other stores

export interface Category {
  name: string;
  type: CategoryType;
  scope: CategoryScope;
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
  ownerId: string;
  category: string;
  monthly: Paise;
}

export interface Reconciliation {
  id: string;
  accountId: string;
  date: ISODate;
  actual: Paise;
  computed: Paise;
  /** actual − computed */
  diff: Paise;
  note: string;
  createdAt: number;
  resolvedByTxId?: string;
}

/** A schedule that posts the same transaction repeatedly (rent, insurance, SIP). */
export interface Recurring {
  id: string;
  name: string;
  /** The transaction to post; its date is replaced by each occurrence. */
  template: TxnInput;
  rule: Rule;
  /** Occurrences already posted (index of the next one). */
  posted: number;
  nextDate: ISODate | null;
  active: boolean;
  createdAt: number;
}

/** Receipt photo for a transaction, stored inside the app database. */
export interface Receipt {
  txnId: string;
  blob: Blob;
  mime: string;
  createdAt: number;
}

export interface Settings {
  highValueThreshold: Paise;
  nearLimitPct: number;
  theme: 'system' | 'dark' | 'light' | 'black';
  accent: 'blue' | 'green' | 'purple' | 'orange' | 'rose' | 'teal';
  lockEnabled: boolean;
  lastBackupAt: number | null;
  /** Budget alerts already shown: "owner|category|YYYY-MM|level". */
  budgetAlerts: string[];
  /** Notify before credit card due dates. */
  cardReminders: boolean;
  /** App lock: SHA-256 of salt+PIN, or null when the lock is off. */
  pinHash: string | null;
  pinSalt: string;
  /** Allow fingerprint/face to unlock (PIN stays as fallback). */
  biometricUnlock: boolean;
  /** Daily "log your spending" reminder time "HH:MM", or null. */
  dailyReminderTime: string | null;
  /** Save an Excel backup automatically every 7 days (Android). */
  autoBackup: boolean;
  /** Daily snapshot in app storage, copied to Google Drive by Android Auto Backup. */
  dailySnapshot: boolean;
  /** How often to look for a new app version. */
  updateCheck: 'off' | 'daily' | 'weekly';
  lastUpdateCheck: number | null;
}

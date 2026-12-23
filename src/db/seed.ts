import type { AccountType, CategoryType, Owner, Settings } from './types';

/** Defaults taken from the user's original "Lists & Settings" tab (schema v1). */
export const SEED_CATEGORIES: [string, CategoryType][] = [
  ['Rent', 'Essential'],
  ['Outside Foods', 'Non-Essential'],
  ['Outside Snacks', 'Non-Essential'],
  ['Groceries', 'Essential'],
  ['Recharge', 'Essential'],
  ['Shopping', 'Non-Essential'],
  ['Toiletries', 'Essential'],
  ['Investment', 'Investment'],
  ['Bike', 'Essential'],
  ['Insurance', 'Essential'],
  ['Entertainment', 'Non-Essential'],
  ['Medical', 'Essential'],
  ['Travel / Transportation', 'Essential'],
  ['Electricity & Utilities', 'Essential'],
  ['Education / Learning', 'Essential'],
  ['Family Expenses', 'Essential'],
  ['Miscellaneous', 'Non-Essential'],
];

/** v2: business expense categories (customisable later). */
export const SEED_BUSINESS_CATEGORIES: string[] = [
  'Stock / Raw Material', 'Business Transport', 'Packaging', 'Business Rent', 'Wages', 'Business Misc',
];

export const SEED_LISTS_V1 = {
  paymentMethod: ['UPI', 'Cash', 'Debit Card', 'Credit Card', 'Bank Transfer'],
  account: ['HDFC', 'IOB', 'Cash', 'Other'],
  incomeSource: ['Salary', 'Business Income', 'Other Income'],
} as const;

/** Well-known owner ids so code and tests can refer to them. */
export const OWNER = { me: 'me', business: 'business', family: 'family', shared: 'shared' } as const;

export const SEED_OWNERS: Owner[] = [
  { id: OWNER.me, name: 'Me', kind: 'personal', color: '#4f8cff', order: 0, archived: false },
  { id: OWNER.business, name: "Mother's Business", kind: 'business', color: '#f2994a', order: 1, archived: false },
  { id: OWNER.family, name: 'Family', kind: 'family', color: '#27ae60', order: 2, archived: false },
  { id: OWNER.shared, name: 'Shared', kind: 'shared', color: '#9b51e0', order: 3, archived: false },
];

/** How v1 account names become v2 accounts. Unknown names → type "other". */
export const V1_ACCOUNT_MAP: Record<string, { name: string; institution: string; type: AccountType }> = {
  HDFC: { name: 'HDFC Savings', institution: 'HDFC', type: 'savings' },
  IOB: { name: 'IOB Savings', institution: 'IOB', type: 'savings' },
  Cash: { name: 'Cash', institution: '', type: 'cash' },
  Other: { name: 'Other', institution: '', type: 'other' },
};

export const DEFAULT_SETTINGS: Settings = {
  highValueThreshold: 5000_00,
  nearLimitPct: 0.8,
  theme: 'system',
  accent: 'blue',
  lockEnabled: false,
  lastBackupAt: null,
  budgetAlerts: [],
  cardReminders: true,
  pinHash: null,
  pinSalt: '',
  biometricUnlock: false,
  dailyReminderTime: null,
  autoBackup: true,
  dailySnapshot: true,
  updateCheck: 'weekly',
  lastUpdateCheck: null,
};

const PALETTE = [
  '#4f8cff', '#f2994a', '#27ae60', '#eb5757', '#9b51e0', '#2d9cdb', '#f2c94c', '#6fcf97',
  '#bb6bd9', '#56ccf2', '#e07a5f', '#81b29a', '#f4a261', '#8d99ae', '#ef476f', '#06d6a0', '#a0a0a0',
];
export const colorFor = (i: number) => PALETTE[i % PALETTE.length];

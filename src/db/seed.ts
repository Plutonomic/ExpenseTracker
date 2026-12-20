import type { IDBPTransaction, StoreNames } from 'idb';
import type { TrackerDB } from './schema';
import type { Category, CategoryType, ListKind, Settings } from './types';

/** Defaults taken from the user's original "Lists & Settings" tab. */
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

export const SEED_LISTS: Record<ListKind, string[]> = {
  paymentMethod: ['UPI', 'Cash', 'Debit Card', 'Credit Card', 'Bank Transfer'],
  account: ['HDFC', 'IOB', 'Cash', 'Other'],
  incomeSource: ['Salary', 'Business Income', 'Other Income'],
};

export const DEFAULT_SETTINGS: Settings = {
  highValueThreshold: 5000_00,
  nearLimitPct: 0.8,
  theme: 'system',
  lockEnabled: false,
  lastBackupAt: null,
};

/** Distinct, colour-blind-friendly-ish hues, assigned in order. */
const PALETTE = [
  '#4f8cff', '#f2994a', '#27ae60', '#eb5757', '#9b51e0', '#2d9cdb', '#f2c94c', '#6fcf97',
  '#bb6bd9', '#56ccf2', '#e07a5f', '#81b29a', '#f4a261', '#8d99ae', '#ef476f', '#06d6a0', '#a0a0a0',
];
export const colorFor = (i: number) => PALETTE[i % PALETTE.length];

type UpgradeTx = IDBPTransaction<TrackerDB, StoreNames<TrackerDB>[], 'versionchange'>;

export function seed(tx: UpgradeTx) {
  const cats = tx.objectStore('categories');
  SEED_CATEGORIES.forEach(([name, type], order) => {
    const c: Category = { name, type, color: colorFor(order), order, archived: false };
    void cats.put(c);
  });
  const lists = tx.objectStore('lists');
  (Object.keys(SEED_LISTS) as ListKind[]).forEach(kind =>
    SEED_LISTS[kind].forEach((name, order) => void lists.put({ kind, name, order, archived: false })),
  );
  const settings = tx.objectStore('settings');
  (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).forEach(key =>
    void settings.put({ key, value: DEFAULT_SETTINGS[key] }),
  );
}

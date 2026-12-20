import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Budget, Category, Expense, Income, ListItem, Settings } from './types';
import { seed } from './seed';

export const DB_NAME = 'expense-tracker';
export const DB_VERSION = 1;

export interface TrackerDB extends DBSchema {
  expenses: {
    key: string;
    value: Expense;
    indexes: { date: string; category: string; account: string; 'category-date': [string, string] };
  };
  income: {
    key: string;
    value: Income;
    indexes: { date: string; source: string };
  };
  categories: { key: string; value: Category };
  lists: { key: [string, string]; value: ListItem; indexes: { kind: string } };
  budgets: { key: string; value: Budget };
  settings: { key: string; value: { key: keyof Settings; value: unknown } };
}

export type DB = IDBPDatabase<TrackerDB>;

/**
 * Open (and create/upgrade) the database. Each `if (oldVersion < N)` block is a
 * migration — never edit a released block, add a new one and bump DB_VERSION.
 */
export function openTrackerDB(name = DB_NAME): Promise<DB> {
  return openDB<TrackerDB>(name, DB_VERSION, {
    upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const ex = db.createObjectStore('expenses', { keyPath: 'id' });
        ex.createIndex('date', 'date');
        ex.createIndex('category', 'category');
        ex.createIndex('account', 'account');
        ex.createIndex('category-date', ['category', 'date']);

        const inc = db.createObjectStore('income', { keyPath: 'id' });
        inc.createIndex('date', 'date');
        inc.createIndex('source', 'source');

        db.createObjectStore('categories', { keyPath: 'name' });
        const lists = db.createObjectStore('lists', { keyPath: ['kind', 'name'] });
        lists.createIndex('kind', 'kind');
        db.createObjectStore('budgets', { keyPath: 'category' });
        db.createObjectStore('settings', { keyPath: 'key' });

        seed(tx);
      }
    },
  });
}

let shared: Promise<DB> | null = null;

/** App-wide connection. Also asks the browser not to evict our storage. */
export function getDB(): Promise<DB> {
  if (!shared) {
    shared = openTrackerDB();
    navigator.storage?.persist?.().catch(() => {});
  }
  return shared;
}

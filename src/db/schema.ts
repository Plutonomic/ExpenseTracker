import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import type {
  Account, Budget, Category, ListItem, Leg, Owner, Receipt, Reconciliation, Recurring, Settings, Txn,
} from './types';
import {
  DEFAULT_SETTINGS, OWNER, SEED_BUSINESS_CATEGORIES, SEED_CATEGORIES, SEED_LISTS_V1, SEED_OWNERS,
  V1_ACCOUNT_MAP, colorFor,
} from './seed';

export const DB_NAME = 'expense-tracker';
export const DB_VERSION = 3;

/** Current (v2) schema. */
export interface TrackerDB extends DBSchema {
  owners: { key: string; value: Owner };
  accounts: { key: string; value: Account };
  transactions: {
    key: string;
    value: Txn;
    indexes: { date: string; type: string; category: string; reference: string; refundOf: string };
  };
  legs: {
    key: string;
    value: Leg;
    indexes: { txId: string; accountId: string; ownerId: string; 'accountId-date': [string, string] };
  };
  categories: { key: string; value: Category };
  lists: { key: [string, string]; value: ListItem; indexes: { kind: string } };
  budgets: { key: [string, string]; value: Budget };
  reconciliations: { key: string; value: Reconciliation; indexes: { accountId: string } };
  settings: { key: string; value: { key: keyof Settings; value: unknown } };
  recurring: { key: string; value: Recurring; indexes: { nextDate: string } };
  receipts: { key: string; value: Receipt };
}

export type DB = IDBPDatabase<TrackerDB>;

// The upgrade callback also touches v1-only stores, so it works untyped.
/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyDB = IDBPDatabase<any>;
type AnyTx = IDBPTransaction<any, StoreNames<any>[], 'versionchange'>;

const uuid = () => crypto.randomUUID();

/**
 * Open the database, running every migration from the stored version up to
 * `version`. Never edit a released migration: add a new one and bump DB_VERSION.
 */
export function openTrackerDB(name = DB_NAME, version = DB_VERSION): Promise<DB> {
  return openDB<TrackerDB>(name, version, {
    async upgrade(db, oldVersion, newVersion, tx) {
      const adb = db as unknown as AnyDB;
      const atx = tx as unknown as AnyTx;
      if (oldVersion < 1) migrateTo1(adb, atx);
      if (oldVersion < 2 && (newVersion ?? 0) >= 2) await migrateTo2(adb, atx);
      if (oldVersion < 3 && (newVersion ?? 0) >= 3) migrateTo3(adb);
    },
  }) as Promise<DB>;
}

// ------------------------------------------------------------ v1 (released in Phase 1)

function migrateTo1(db: AnyDB, tx: AnyTx) {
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

  SEED_CATEGORIES.forEach(([name, type], order) =>
    void tx.objectStore('categories').put({ name, type, color: colorFor(order), order, archived: false }));
  (Object.keys(SEED_LISTS_V1) as (keyof typeof SEED_LISTS_V1)[]).forEach(kind =>
    SEED_LISTS_V1[kind].forEach((name, order) =>
      void tx.objectStore('lists').put({ kind, name, order, archived: false })));
  (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).forEach(key =>
    void tx.objectStore('settings').put({ key, value: DEFAULT_SETTINGS[key] }));
}

// ------------------------------------------------------------ v2: ledger, accounts, owners

/** v1 shapes, only needed to read old rows during migration. */
interface V1Expense {
  id: string; date: string; description: string; category: string; paymentMethod: string;
  amount: number; account: string; notes: string; receiptPath?: string; createdAt: number; updatedAt: number;
}
interface V1Income {
  id: string; date: string; source: string; description: string; amount: number;
  account: string; notes: string; createdAt: number; updatedAt: number;
}

async function migrateTo2(db: AnyDB, tx: AnyTx) {
  // New stores
  db.createObjectStore('owners', { keyPath: 'id' });
  db.createObjectStore('accounts', { keyPath: 'id' });
  const txs = db.createObjectStore('transactions', { keyPath: 'id' });
  txs.createIndex('date', 'date');
  txs.createIndex('type', 'type');
  txs.createIndex('category', 'category');
  txs.createIndex('reference', 'reference', { unique: true });
  txs.createIndex('refundOf', 'refundOf');
  const legs = db.createObjectStore('legs', { keyPath: 'id' });
  legs.createIndex('txId', 'txId');
  legs.createIndex('accountId', 'accountId');
  legs.createIndex('ownerId', 'ownerId');
  legs.createIndex('accountId-date', ['accountId', 'date']);
  const recs = db.createObjectStore('reconciliations', { keyPath: 'id' });
  recs.createIndex('accountId', 'accountId');

  for (const o of SEED_OWNERS) await tx.objectStore('owners').put(o);

  // Accounts from the v1 "account" list, plus a credit card and business cash.
  const listStore = tx.objectStore('lists');
  const v1Accounts: { name: string; order: number }[] = (await listStore.index('kind').getAll('account'))
    .sort((a: { order: number }, b: { order: number }) => a.order - b.order);
  const byV1Name = new Map<string, string>();
  let order = 0;
  const addAccount = async (a: Omit<Account, 'id' | 'order'>) => {
    const acc: Account = { ...a, id: uuid(), order: order++ };
    await tx.objectStore('accounts').put(acc);
    return acc.id;
  };
  const accountFor = async (v1Name: string) => {
    const key = v1Name || 'Other';
    if (!byV1Name.has(key)) {
      const m = V1_ACCOUNT_MAP[key] ?? { name: key, institution: '', type: 'other' as const };
      byV1Name.set(key, await addAccount({
        ...m, holderOwnerId: OWNER.me, defaultOwnerId: OWNER.me, status: 'active', description: '',
      }));
    }
    return byV1Name.get(key)!;
  };
  for (const a of v1Accounts) await accountFor(a.name);
  await addAccount({
    name: 'HDFC Credit Card', institution: 'HDFC', type: 'credit_card', holderOwnerId: OWNER.me,
    defaultOwnerId: OWNER.me, status: 'active', description: '',
    card: { limit: 0, statementDay: 1, dueDays: 20 },
  });
  await addAccount({
    name: 'Business Cash', institution: '', type: 'cash', holderOwnerId: OWNER.business,
    defaultOwnerId: OWNER.business, status: 'active', description: "Mother's cash takings",
  });
  for (const a of v1Accounts) await listStore.delete(['account', a.name]);

  // Business categories + scope on existing ones.
  const cats = tx.objectStore('categories');
  const existing: Category[] = await cats.getAll();
  for (const c of existing) await cats.put({ ...c, scope: 'personal' });
  for (const [i, name] of SEED_BUSINESS_CATEGORIES.entries()) {
    if (!(await cats.get(name))) {
      await cats.put({
        name, type: 'Essential', scope: 'business', color: colorFor(existing.length + i),
        order: existing.length + i, archived: false,
      });
    }
  }
  if (!(await listStore.get(['incomeSource', 'Business Sales']))) {
    const n = (await listStore.index('kind').getAll('incomeSource')).length;
    await listStore.put({ kind: 'incomeSource', name: 'Business Sales', order: n, archived: false });
  }

  // Expenses & income → transactions + legs (owner Me, as in v1).
  const putTxn = async (t: Txn) => {
    await tx.objectStore('transactions').put(t);
    await tx.objectStore('legs').put({
      id: uuid(), txId: t.id, accountId: t.accountId!, ownerId: OWNER.me,
      amount: t.type === 'expense' ? -t.amount : t.amount, date: t.date,
    });
  };
  for (const e of (await tx.objectStore('expenses').getAll()) as V1Expense[]) {
    await putTxn({
      type: 'expense', id: e.id, date: e.date, description: e.description, notes: e.notes,
      paymentMethod: e.paymentMethod, category: e.category, amount: e.amount,
      accountId: await accountFor(e.account), ownerId: OWNER.me,
      ...(e.receiptPath ? { receiptPath: e.receiptPath } : {}),
      createdAt: e.createdAt, updatedAt: e.updatedAt,
    });
  }
  for (const i of (await tx.objectStore('income').getAll()) as V1Income[]) {
    await putTxn({
      type: 'income', id: i.id, date: i.date, description: i.description, notes: i.notes,
      source: i.source, amount: i.amount, accountId: await accountFor(i.account), ownerId: OWNER.me,
      createdAt: i.createdAt, updatedAt: i.updatedAt,
    });
  }
  db.deleteObjectStore('expenses');
  db.deleteObjectStore('income');

  // Budgets become per owner.
  const oldBudgets: { category: string; monthly: number }[] = await tx.objectStore('budgets').getAll();
  db.deleteObjectStore('budgets');
  db.createObjectStore('budgets', { keyPath: ['ownerId', 'category'] });
  for (const b of oldBudgets) {
    await tx.objectStore('budgets').put({ ownerId: OWNER.me, category: b.category, monthly: b.monthly });
  }
}

// ------------------------------------------------------------ v3: recurring schedules, receipt photos

function migrateTo3(db: AnyDB) {
  const rec = db.createObjectStore('recurring', { keyPath: 'id' });
  rec.createIndex('nextDate', 'nextDate');
  db.createObjectStore('receipts', { keyPath: 'txnId' });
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

import type { DB } from './schema';
import { DEFAULT_SETTINGS, colorFor } from './seed';
import type {
  Budget, Category, CategoryType, Expense, ISODate, Income, ListItem, ListKind,
  NewExpense, NewIncome, Settings,
} from './types';

const newId = () => crypto.randomUUID();
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export class ValidationError extends Error {}

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new ValidationError(msg);
}

function validateMoneyRow(r: { date: string; amount: number }) {
  check(DATE_RE.test(r.date) && !Number.isNaN(Date.parse(r.date)), `Invalid date "${r.date}"`);
  check(Number.isInteger(r.amount) && r.amount > 0, 'Amount must be a positive number of paise');
}

export interface DateRange { from?: ISODate; to?: ISODate }

const rangeKey = ({ from, to }: DateRange) =>
  from && to ? IDBKeyRange.bound(from, to)
  : from ? IDBKeyRange.lowerBound(from)
  : to ? IDBKeyRange.upperBound(to)
  : undefined;

/** Newest first, ties broken by creation time (latest entry on top). */
const byDateDesc = <T extends { date: string; createdAt: number }>(a: T, b: T) =>
  b.date.localeCompare(a.date) || b.createdAt - a.createdAt;

export function createRepo(db: DB) {
  // ------------------------------------------------------------ expenses
  const expenses = {
    async add(input: NewExpense): Promise<Expense> {
      validateMoneyRow(input);
      check(input.category, 'Category is required');
      const now = Date.now();
      const row: Expense = {
        ...input,
        id: input.id ?? newId(),
        description: input.description.trim(),
        notes: input.notes.trim(),
        createdAt: now,
        updatedAt: now,
      };
      await db.add('expenses', row);
      return row;
    },

    async update(id: string, patch: Partial<NewExpense>): Promise<Expense> {
      const tx = db.transaction('expenses', 'readwrite');
      const cur = await tx.store.get(id);
      check(cur, `Expense ${id} not found`);
      const next: Expense = { ...cur, ...patch, id, createdAt: cur.createdAt, updatedAt: Date.now() };
      validateMoneyRow(next);
      await tx.store.put(next);
      await tx.done;
      return next;
    },

    get: (id: string) => db.get('expenses', id),
    remove: (id: string) => db.delete('expenses', id),

    async duplicate(id: string, date?: ISODate): Promise<Expense> {
      const src = await db.get('expenses', id);
      check(src, `Expense ${id} not found`);
      const { id: _i, createdAt: _c, updatedAt: _u, receiptPath: _r, ...rest } = src;
      return expenses.add({ ...rest, date: date ?? src.date });
    },

    async list(range: DateRange = {}): Promise<Expense[]> {
      const rows = await db.getAllFromIndex('expenses', 'date', rangeKey(range));
      return rows.sort(byDateDesc);
    },

    count: () => db.count('expenses'),

    /** Recent distinct descriptions with the fields last used — for quick-add suggestions. */
    async suggestions(limit = 30) {
      const seen = new Map<string, Pick<Expense, 'description' | 'category' | 'paymentMethod' | 'account' | 'amount'>>();
      let cursor = await db.transaction('expenses').store.index('date').openCursor(null, 'prev');
      while (cursor && seen.size < limit) {
        const e = cursor.value;
        const k = e.description.toLowerCase();
        if (k && !seen.has(k)) {
          seen.set(k, { description: e.description, category: e.category, paymentMethod: e.paymentMethod, account: e.account, amount: e.amount });
        }
        cursor = await cursor.continue();
      }
      return [...seen.values()];
    },
  };

  // ------------------------------------------------------------ income
  const income = {
    async add(input: NewIncome): Promise<Income> {
      validateMoneyRow(input);
      const now = Date.now();
      const row: Income = {
        ...input, id: input.id ?? newId(),
        description: input.description.trim(), notes: input.notes.trim(),
        createdAt: now, updatedAt: now,
      };
      await db.add('income', row);
      return row;
    },
    async update(id: string, patch: Partial<NewIncome>): Promise<Income> {
      const tx = db.transaction('income', 'readwrite');
      const cur = await tx.store.get(id);
      check(cur, `Income ${id} not found`);
      const next: Income = { ...cur, ...patch, id, createdAt: cur.createdAt, updatedAt: Date.now() };
      validateMoneyRow(next);
      await tx.store.put(next);
      await tx.done;
      return next;
    },
    get: (id: string) => db.get('income', id),
    remove: (id: string) => db.delete('income', id),
    async list(range: DateRange = {}): Promise<Income[]> {
      return (await db.getAllFromIndex('income', 'date', rangeKey(range))).sort(byDateDesc);
    },
  };

  // ------------------------------------------------------------ categories
  const categories = {
    async list(includeArchived = false): Promise<Category[]> {
      const all = (await db.getAll('categories')).sort((a, b) => a.order - b.order);
      return includeArchived ? all : all.filter(c => !c.archived);
    },
    async add(name: string, type: CategoryType): Promise<Category> {
      name = name.trim();
      check(name, 'Name is required');
      check(!(await db.get('categories', name)), `Category "${name}" already exists`);
      const order = await db.count('categories');
      const c: Category = { name, type, color: colorFor(order), order, archived: false };
      await db.add('categories', c);
      return c;
    },
    async update(name: string, patch: Partial<Omit<Category, 'name'>>) {
      const cur = await db.get('categories', name);
      check(cur, `Category "${name}" not found`);
      await db.put('categories', { ...cur, ...patch, name });
    },
    /** Rename everywhere: category record, its budget and every expense using it — atomically. */
    async rename(from: string, to: string) {
      to = to.trim();
      check(to, 'Name is required');
      if (from === to) return;
      const tx = db.transaction(['categories', 'budgets', 'expenses'], 'readwrite');
      const cats = tx.objectStore('categories');
      const cur = await cats.get(from);
      check(cur, `Category "${from}" not found`);
      check(!(await cats.get(to)), `Category "${to}" already exists`);
      await cats.delete(from);
      await cats.put({ ...cur, name: to });
      const budgets = tx.objectStore('budgets');
      const b = await budgets.get(from);
      if (b) { await budgets.delete(from); await budgets.put({ ...b, category: to }); }
      const ex = tx.objectStore('expenses');
      const now = Date.now();
      for (const e of await ex.index('category').getAll(from)) await ex.put({ ...e, category: to, updatedAt: now });
      await tx.done;
    },
    /** Archive instead of delete when expenses use it (keeps history intact). */
    async remove(name: string): Promise<'deleted' | 'archived'> {
      const used = await db.countFromIndex('expenses', 'category', name);
      if (used) { await categories.update(name, { archived: true }); return 'archived'; }
      await db.delete('categories', name);
      await db.delete('budgets', name);
      return 'deleted';
    },
  };

  // ------------------------------------------------------------ simple lists
  const lists = {
    async list(kind: ListKind, includeArchived = false): Promise<ListItem[]> {
      const all = (await db.getAllFromIndex('lists', 'kind', kind)).sort((a, b) => a.order - b.order);
      return includeArchived ? all : all.filter(i => !i.archived);
    },
    async add(kind: ListKind, name: string): Promise<ListItem> {
      name = name.trim();
      check(name, 'Name is required');
      check(!(await db.get('lists', [kind, name])), `"${name}" already exists`);
      const item: ListItem = { kind, name, order: await db.countFromIndex('lists', 'kind', kind), archived: false };
      await db.add('lists', item);
      return item;
    },
    async setArchived(kind: ListKind, name: string, archived: boolean) {
      const cur = await db.get('lists', [kind, name]);
      check(cur, `"${name}" not found`);
      await db.put('lists', { ...cur, archived });
    },
  };

  // ------------------------------------------------------------ budgets
  const budgets = {
    list: () => db.getAll('budgets'),
    async set(category: string, monthly: number) {
      check(Number.isInteger(monthly) && monthly >= 0, 'Budget must be ≥ 0 paise');
      if (monthly === 0) return db.delete('budgets', category);
      await db.put('budgets', { category, monthly } satisfies Budget);
    },
  };

  // ------------------------------------------------------------ settings
  const settings = {
    async get(): Promise<Settings> {
      const rows = await db.getAll('settings');
      const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
      for (const r of rows) out[r.key] = r.value;
      return out as unknown as Settings;
    },
    async set<K extends keyof Settings>(key: K, value: Settings[K]) {
      await db.put('settings', { key, value });
    },
  };

  /** Delete every expense and income entry (lists, budgets, settings kept). */
  async function clearEntries() {
    const tx = db.transaction(['expenses', 'income'], 'readwrite');
    await Promise.all([tx.objectStore('expenses').clear(), tx.objectStore('income').clear(), tx.done]);
  }

  return { expenses, income, categories, lists, budgets, settings, clearEntries };
}

export type Repo = ReturnType<typeof createRepo>;

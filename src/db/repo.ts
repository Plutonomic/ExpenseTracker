import { DB_VERSION, type DB, type TrackerDB } from './schema';
import { DEFAULT_SETTINGS, colorFor } from './seed';
import {
  ValidationError, accountsOf, addDays, check, legsFor, ownersOf, reportEffect, validateShape,
  lastStatementDate, dayBefore, isISODate,
} from './ledger';
import { dueDates, occurrence, type Rule } from './recurrence';
import type {
  Account, AccountType, Budget, Category, CategoryScope, CategoryType, ISODate, Leg, ListItem,
  ListKind, Owner, OwnerKind, Paise, Reconciliation, Recurring, Settings, Txn, TxnInput, TxnType,
} from './types';

export { ValidationError };

const newId = () => crypto.randomUUID();
const today = (): ISODate => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export interface DateRange { from?: ISODate; to?: ISODate }

export interface TxnFilter extends DateRange {
  type?: TxnType | TxnType[];
  accountId?: string;
  accountType?: AccountType;
  ownerId?: string;
  category?: string;
  search?: string;
}

export interface AccountBalance {
  balance: Paise;
  byOwner: Record<string, Paise>;
}

export interface CardStatus {
  limit: Paise;
  outstanding: Paise;
  available: Paise;
  statementDate: ISODate;
  statementAmount: Paise;
  paidSinceStatement: Paise;
  dueAmount: Paise;
  dueDate: ISODate;
}

export type BudgetLevel = 'within' | 'near' | 'over';

/** Within until the near-limit share, near up to 100%, over above it. */
export const budgetLevel = (pct: number, nearPct: number): BudgetLevel =>
  pct > 1 ? 'over' : pct >= nearPct ? 'near' : 'within';

export interface BudgetRow {
  category: string; budget: Paise; spent: Paise; remaining: Paise; pct: number; status: BudgetLevel;
}
export interface BudgetReport {
  month: string;
  rows: BudgetRow[];
  unbudgeted: { category: string; spent: Paise }[];
  total: { budget: Paise; spent: Paise };
}

export interface Summary {
  income: Paise;
  expense: Paise;
  net: Paise;
  byCategory: Record<string, Paise>;
}

const rangeKey = ({ from, to }: DateRange) =>
  from && to ? IDBKeyRange.bound(from, to)
  : from ? IDBKeyRange.lowerBound(from)
  : to ? IDBKeyRange.upperBound(to)
  : undefined;

/** Newest first; ties broken by creation time. */
const byDateDesc = (a: Txn, b: Txn) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt;

type Stores = 'transactions' | 'legs' | 'accounts' | 'owners' | 'reconciliations' | 'receipts';
const TX_STORES: Stores[] = ['transactions', 'legs', 'accounts', 'owners', 'reconciliations', 'receipts'];

export function createRepo(db: DB) {
  // ================================================================ owners
  const owners = {
    async list(includeArchived = false): Promise<Owner[]> {
      const all = (await db.getAll('owners')).sort((a, b) => a.order - b.order);
      return includeArchived ? all : all.filter(o => !o.archived);
    },
    get: (id: string) => db.get('owners', id),
    async add(name: string, kind: OwnerKind): Promise<Owner> {
      name = name.trim();
      check(name, 'Name is required');
      const all = await db.getAll('owners');
      check(!all.some(o => o.name.toLowerCase() === name.toLowerCase()), `Owner "${name}" already exists`);
      const o: Owner = { id: newId(), name, kind, color: colorFor(all.length + 4), order: all.length, archived: false };
      await db.add('owners', o);
      return o;
    },
    async update(id: string, patch: Partial<Omit<Owner, 'id'>>) {
      const cur = await db.get('owners', id);
      check(cur, 'Owner not found');
      await db.put('owners', { ...cur, ...patch, id });
    },
    /** Owners holding money or used in history are archived, never deleted. */
    async remove(id: string): Promise<'deleted' | 'archived'> {
      if (await db.countFromIndex('legs', 'ownerId', id)) {
        await owners.update(id, { archived: true });
        return 'archived';
      }
      await db.delete('owners', id);
      return 'deleted';
    },
  };

  // ================================================================ accounts
  const accounts = {
    async list(includeArchived = false): Promise<Account[]> {
      const all = (await db.getAll('accounts')).sort((a, b) => a.order - b.order);
      return includeArchived ? all : all.filter(a => a.status === 'active');
    },
    get: (id: string) => db.get('accounts', id),

    /** Create an account; optional opening balances split by owner. */
    async add(
      input: Omit<Account, 'id' | 'order' | 'status'> & { status?: Account['status'] },
      opening: { ownerId: string; amount: Paise; date?: ISODate }[] = [],
    ): Promise<Account> {
      check(input.name.trim(), 'Account name is required');
      check(await db.get('owners', input.holderOwnerId), 'Unknown account holder');
      check(await db.get('owners', input.defaultOwnerId), 'Unknown default owner');
      if (input.type === 'credit_card') {
        check(input.card, 'Credit card details are required');
        check(Number.isInteger(input.card.limit) && input.card.limit >= 0, 'Invalid credit limit');
        check(input.card.statementDay >= 1 && input.card.statementDay <= 28, 'Statement day must be 1–28');
        check(input.card.dueDays >= 0 && input.card.dueDays <= 60, 'Due days must be 0–60');
      }
      const acc: Account = {
        ...input, name: input.name.trim(), id: newId(), status: input.status ?? 'active',
        order: await db.count('accounts'),
      };
      await db.add('accounts', acc);
      for (const o of opening) {
        if (o.amount) {
          await txns.add({
            type: 'opening', date: o.date ?? today(), accountId: acc.id, ownerId: o.ownerId,
            amount: o.amount, description: 'Opening balance', notes: '',
          });
        }
      }
      return acc;
    },

    async update(id: string, patch: Partial<Omit<Account, 'id'>>) {
      const cur = await db.get('accounts', id);
      check(cur, 'Account not found');
      const next = { ...cur, ...patch, id };
      if (next.type === 'credit_card') check(next.card, 'Credit card details are required');
      await db.put('accounts', next);
    },

    archive: (id: string) => accounts.update(id, { status: 'archived' }),

    /** Delete only an unused account; otherwise archive it to keep history intact. */
    async remove(id: string): Promise<'deleted' | 'archived'> {
      if (await db.countFromIndex('legs', 'accountId', id)) {
        await accounts.archive(id);
        return 'archived';
      }
      await db.delete('accounts', id);
      return 'deleted';
    },

    /** Balance of one account (optionally as of a date, inclusive). */
    async balance(id: string, asOf?: ISODate): Promise<AccountBalance> {
      const range = IDBKeyRange.bound([id, ''], [id, asOf ?? '\uffff']);
      const legs = await db.getAllFromIndex('legs', 'accountId-date', range);
      return sumLegs(legs);
    },

    /** Credit card position: outstanding, available credit and the current bill. */
    async cardStatus(id: string, on: ISODate = today()): Promise<CardStatus> {
      const acc = await db.get('accounts', id);
      check(acc?.type === 'credit_card' && acc.card, 'Not a credit card account');
      const { limit, statementDay, dueDays } = acc.card;
      const legs = await db.getAllFromIndex('legs', 'accountId-date', IDBKeyRange.bound([id, ''], [id, on]));
      const statementDate = lastStatementDate(on, statementDay);
      let balance = 0, atStatement = 0, paid = 0;
      for (const l of legs) {
        balance += l.amount;
        if (l.date <= dayBefore(statementDate)) atStatement += l.amount;
        else if (l.amount > 0) paid += l.amount;
      }
      const outstanding = -balance || 0; // avoid -0
      const statementAmount = Math.max(0, -atStatement);
      return {
        limit,
        outstanding,
        available: limit - outstanding,
        statementDate,
        statementAmount,
        paidSinceStatement: paid,
        dueAmount: Math.max(0, statementAmount - paid),
        dueDate: addDays(statementDate, dueDays),
      };
    },
  };

  function sumLegs(legs: Leg[]): AccountBalance {
    const byOwner: Record<string, Paise> = {};
    let balance = 0;
    for (const l of legs) {
      balance += l.amount;
      byOwner[l.ownerId] = (byOwner[l.ownerId] ?? 0) + l.amount;
    }
    for (const k of Object.keys(byOwner)) if (byOwner[k] === 0) delete byOwner[k];
    return { balance, byOwner };
  }

  // ================================================================ transactions

  /** Validate against stored data and fill in derived fields. Runs inside `tx`. */
  async function prepare(
    tx: ReturnType<typeof writeTx>, input: TxnInput, existing?: Txn, newTxnId?: string,
  ): Promise<Txn> {
    const now = Date.now();
    const t = {
      ...input,
      description: input.description.trim(),
      notes: input.notes.trim(),
      reference: input.reference?.trim() || undefined,
      id: existing?.id ?? newTxnId ?? newId(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    } as Txn;
    if (!t.reference) delete t.reference;
    if (existing?.recurringId && !t.recurringId) t.recurringId = existing.recurringId;
    validateShape(t);

    if (t.type === 'refund') {
      const orig = await tx.objectStore('transactions').get(t.refundOf);
      check(orig && orig.type === 'expense', 'A refund must be linked to an expense');
      t.accountId = t.accountId || orig.accountId;
      t.ownerId = orig.ownerId;
      t.category = orig.category;
      const siblings = await tx.objectStore('transactions').index('refundOf').getAll(t.refundOf);
      const refunded = siblings.filter(s => s.id !== t.id).reduce((s, r) => s + r.amount, 0);
      check(refunded + t.amount <= orig.amount, 'Refunds cannot exceed the original expense');
    }

    for (const id of accountsOf(t)) {
      const a = await tx.objectStore('accounts').get(id);
      check(a, 'Unknown account');
      const unchanged = existing && accountsOf(existing).includes(id);
      check(a.status === 'active' || unchanged, `Account "${a.name}" is archived`);
    }
    for (const id of ownersOf(t)) check(await tx.objectStore('owners').get(id), 'Unknown owner');

    if (t.reference) {
      const dup = await tx.objectStore('transactions').index('reference').get(t.reference);
      check(!dup || dup.id === t.id, `Reference "${t.reference}" is already used`);
    }

    if (existing?.type === 'expense') {
      const refunds = await tx.objectStore('transactions').index('refundOf').getAll(existing.id);
      if (refunds.length) {
        check(t.type === 'expense', 'This expense has refunds; delete them first');
        const refunded = refunds.reduce((s, r) => s + r.amount, 0);
        check(t.amount >= refunded, 'Amount cannot be less than what was already refunded');
      }
    }
    return t;
  }

  const writeTx = () => db.transaction(TX_STORES, 'readwrite');

  async function writeLegs(tx: ReturnType<typeof writeTx>, t: Txn) {
    const legStore = tx.objectStore('legs');
    for (const key of await legStore.index('txId').getAllKeys(t.id)) await legStore.delete(key);
    for (const l of legsFor(t, newId)) await legStore.put(l);
  }

  const txns = {
    /**
     * Record a transaction and its legs atomically. `opts.id` keeps a known id
     * (restoring an exported workbook); it must not exist yet.
     */
    async add(input: TxnInput, opts: { id?: string } = {}): Promise<Txn> {
      const tx = writeTx();
      try {
        if (opts.id) check(!(await tx.objectStore('transactions').get(opts.id)), 'Transaction id already exists');
        const t = await prepare(tx, input, undefined, opts.id);
        await tx.objectStore('transactions').add(t);
        await writeLegs(tx, t);
        await tx.done;
        return t;
      } catch (e) {
        abort(tx);
        throw e;
      }
    },

    /** Replace a transaction (any field, even its type); legs are re-posted. */
    async update(id: string, input: TxnInput): Promise<Txn> {
      const tx = writeTx();
      try {
        const existing = await tx.objectStore('transactions').get(id);
        check(existing, 'Transaction not found');
        const t = await prepare(tx, input, existing);
        await tx.objectStore('transactions').put(t);
        await writeLegs(tx, t);
        await tx.done;
        return t;
      } catch (e) {
        abort(tx);
        throw e;
      }
    },

    async remove(id: string): Promise<void> {
      const tx = writeTx();
      try {
        const refunds = await tx.objectStore('transactions').index('refundOf').count(id);
        check(!refunds, 'This expense has refunds; delete them first');
        const legStore = tx.objectStore('legs');
        for (const key of await legStore.index('txId').getAllKeys(id)) await legStore.delete(key);
        await tx.objectStore('transactions').delete(id);
        await tx.objectStore('receipts').delete(id);
        const recStore = tx.objectStore('reconciliations');
        for (const r of await recStore.getAll()) {
          if (r.resolvedByTxId === id) await recStore.put({ ...r, resolvedByTxId: undefined });
        }
        await tx.done;
      } catch (e) {
        abort(tx);
        throw e;
      }
    },

    get: (id: string) => db.get('transactions', id),
    legs: (id: string) => db.getAllFromIndex('legs', 'txId', id),
    count: () => db.count('transactions'),

    async list(f: TxnFilter = {}): Promise<Txn[]> {
      let rows = await db.getAllFromIndex('transactions', 'date', rangeKey(f));
      const types = f.type ? new Set(Array.isArray(f.type) ? f.type : [f.type]) : null;
      let typeAccounts: Set<string> | null = null;
      if (f.accountType) {
        typeAccounts = new Set((await db.getAll('accounts')).filter(a => a.type === f.accountType).map(a => a.id));
      }
      const q = f.search?.trim().toLowerCase();
      rows = rows.filter(t =>
        (!types || types.has(t.type))
        && (!f.accountId || accountsOf(t).includes(f.accountId))
        && (!typeAccounts || accountsOf(t).some(id => typeAccounts!.has(id)))
        && (!f.ownerId || ownersOf(t).includes(f.ownerId))
        && (!f.category || t.category === f.category)
        && (!q || t.description.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q)
            || (t.reference ?? '').toLowerCase().includes(q)));
      return rows.sort(byDateDesc);
    },

    /**
     * Possible duplicates of an entry about to be saved: same type, date,
     * amount and account. The UI asks "Save anyway?".
     */
    async findDuplicates(input: TxnInput): Promise<Txn[]> {
      const same = await db.getAllFromIndex('transactions', 'date', input.date);
      const accs = accountsOf(input as Txn).join();
      return same.filter(t => t.type === input.type && t.amount === input.amount && accountsOf(t).join() === accs);
    },

    /** Recent distinct expense descriptions with the fields last used, for quick-add. */
    async suggestions(limit = 30) {
      const seen = new Map<string, Txn & { type: 'expense' }>();
      let cursor = await db.transaction('transactions').store.index('date').openCursor(null, 'prev');
      while (cursor && seen.size < limit) {
        const t = cursor.value;
        const k = t.description.toLowerCase();
        if (t.type === 'expense' && k && !seen.has(k)) seen.set(k, t);
        cursor = await cursor.continue();
      }
      return [...seen.values()].map(t => ({
        description: t.description, category: t.category, paymentMethod: t.paymentMethod ?? '',
        accountId: t.accountId, ownerId: t.ownerId, amount: t.amount,
      }));
    },
  };

  function abort(tx: ReturnType<typeof writeTx>) {
    try { tx.abort(); } catch { /* already finished */ }
    tx.done.catch(() => {});
  }

  // ================================================================ balances & reports
  const reports = {
    /** Every account's balance with owner split, plus owner totals (all as of a date). */
    async balances(asOf?: ISODate) {
      const legs = await db.getAll('legs');
      const byAccount: Record<string, AccountBalance> = {};
      const byOwner: Record<string, Paise> = {};
      for (const l of legs) {
        if (asOf && l.date > asOf) continue;
        const a = (byAccount[l.accountId] ??= { balance: 0, byOwner: {} });
        a.balance += l.amount;
        a.byOwner[l.ownerId] = (a.byOwner[l.ownerId] ?? 0) + l.amount;
        byOwner[l.ownerId] = (byOwner[l.ownerId] ?? 0) + l.amount;
      }
      return { byAccount, byOwner };
    },

    /**
     * Income vs expense for a period. Pass `ownerId` to keep owners apart:
     * money that belongs to someone else never counts as your income.
     * Transfers, reallocations, openings and adjustments are excluded.
     */
    async summary(f: DateRange & { ownerId?: string; accountId?: string } = {}): Promise<Summary> {
      const rows = await db.getAllFromIndex('transactions', 'date', rangeKey(f));
      const out: Summary = { income: 0, expense: 0, net: 0, byCategory: {} };
      for (const t of rows) {
        if (f.ownerId && t.ownerId !== f.ownerId) continue;
        if (f.accountId && t.accountId !== f.accountId) continue;
        const e = reportEffect(t);
        out.income += e.income;
        out.expense += e.expense;
        if (e.expense && t.category) out.byCategory[t.category] = (out.byCategory[t.category] ?? 0) + e.expense;
      }
      out.net = out.income - out.expense;
      return out;
    },

    /** Per-month summary, oldest first, for trend charts. */
    async monthly(f: DateRange & { ownerId?: string } = {}) {
      const rows = await db.getAllFromIndex('transactions', 'date', rangeKey(f));
      const months = new Map<string, { month: string; income: Paise; expense: Paise; net: Paise }>();
      for (const t of rows) {
        if (f.ownerId && t.ownerId !== f.ownerId) continue;
        const e = reportEffect(t);
        if (!e.income && !e.expense) continue;
        const m = t.date.slice(0, 7);
        const row = months.get(m) ?? { month: m, income: 0, expense: 0, net: 0 };
        row.income += e.income;
        row.expense += e.expense;
        row.net = row.income - row.expense;
        months.set(m, row);
      }
      return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
    },

    /** Daily income by payment method (e.g. business Cash vs UPI), and expenses. */
    async daily(f: DateRange & { ownerId?: string } = {}) {
      const rows = await db.getAllFromIndex('transactions', 'date', rangeKey(f));
      const days = new Map<string, { date: string; incomeByMethod: Record<string, Paise>; income: Paise; expense: Paise }>();
      for (const t of rows) {
        if (f.ownerId && t.ownerId !== f.ownerId) continue;
        const e = reportEffect(t);
        if (!e.income && !e.expense) continue;
        const d = days.get(t.date) ?? { date: t.date, incomeByMethod: {}, income: 0, expense: 0 };
        d.income += e.income;
        d.expense += e.expense;
        if (e.income) {
          const m = t.paymentMethod || 'Other';
          d.incomeByMethod[m] = (d.incomeByMethod[m] ?? 0) + e.income;
        }
        days.set(t.date, d);
      }
      return [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
    },

    /**
     * Outstanding loans between owners, from reallocations marked as loans.
     * `{ from, to, amount }` = `to` owes `from` this much.
     */
    async loans() {
      const rows = await db.getAllFromIndex('transactions', 'type', 'reallocation');
      const net = new Map<string, number>();
      for (const t of rows) {
        if (t.type !== 'reallocation' || !t.isLoan) continue;
        const [a, b] = [t.fromOwnerId, t.toOwnerId].sort();
        const key = `${a}|${b}`;
        net.set(key, (net.get(key) ?? 0) + (t.fromOwnerId === a ? t.amount : -t.amount));
      }
      return [...net.entries()]
        .filter(([, v]) => v !== 0)
        .map(([k, v]) => {
          const [a, b] = k.split('|');
          return v > 0 ? { from: a, to: b, amount: v } : { from: b, to: a, amount: -v };
        });
    },

    /**
     * Budget vs actual for one owner and month (`YYYY-MM`). Also lists
     * categories with spending but no budget. Status uses the near-limit setting.
     */
    async budgetStatus(ownerId: string, month: string): Promise<BudgetReport> {
      const [{ byCategory }, list, s] = await Promise.all([
        reports.summary({ from: `${month}-01`, to: `${month}-31`, ownerId }),
        budgets.list(ownerId),
        settings.get(),
      ]);
      const rows: BudgetRow[] = list.map(b => {
        const spent = byCategory[b.category] ?? 0;
        const pct = b.monthly ? spent / b.monthly : 0;
        return {
          category: b.category, budget: b.monthly, spent, remaining: b.monthly - spent, pct,
          status: budgetLevel(pct, s.nearLimitPct),
        };
      }).sort((a, b) => b.pct - a.pct);
      const budgeted = new Set(list.map(b => b.category));
      const unbudgeted = Object.entries(byCategory)
        .filter(([c, v]) => !budgeted.has(c) && v > 0)
        .map(([category, spent]) => ({ category, spent }))
        .sort((a, b) => b.spent - a.spent);
      const total = rows.reduce((acc, r) => ({ budget: acc.budget + r.budget, spent: acc.spent + r.spent }), { budget: 0, spent: 0 });
      return { month, rows, unbudgeted, total };
    },

    /** Spending split by category type (Essential / Non-Essential / Investment). */
    async typeSplit(f: DateRange & { ownerId?: string } = {}) {
      const [{ byCategory }, cats] = await Promise.all([reports.summary(f), db.getAll('categories')]);
      const type = new Map(cats.map(c => [c.name, c.type]));
      const out: Record<CategoryType, Paise> = { Essential: 0, 'Non-Essential': 0, Investment: 0 };
      for (const [c, v] of Object.entries(byCategory)) out[type.get(c) ?? 'Non-Essential'] += v;
      return out;
    },

    /** The last `n` months ending with `month`, including empty months (for charts). */
    async lastMonths(n: number, month: string, ownerId?: string) {
      const months: string[] = [];
      const [y, m] = month.split('-').map(Number);
      for (let i = n - 1; i >= 0; i--) {
        const d = new Date(y, m - 1 - i, 1);
        months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
      }
      const data = await reports.monthly({ from: `${months[0]}-01`, to: `${month}-31`, ownerId });
      const by = new Map(data.map(r => [r.month, r]));
      return months.map(mm => by.get(mm) ?? { month: mm, income: 0, expense: 0, net: 0 });
    },
  };

  // ================================================================ reconciliation
  const reconcile = {
    /** Record the real balance seen in the bank/card app. Nothing is changed. */
    async record(accountId: string, actual: Paise, date: ISODate = today(), note = ''): Promise<Reconciliation> {
      check(Number.isInteger(actual), 'Invalid amount');
      const acc = await db.get('accounts', accountId);
      check(acc, 'Account not found');
      const { balance } = await accounts.balance(accountId, date);
      const rec: Reconciliation = {
        id: newId(), accountId, date, actual, computed: balance, diff: actual - balance,
        note: note.trim(), createdAt: Date.now(),
      };
      await db.add('reconciliations', rec);
      return rec;
    },

    async list(accountId: string): Promise<Reconciliation[]> {
      return (await db.getAllFromIndex('reconciliations', 'accountId', accountId))
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    },

    /** Transactions on the account since its last matched reconciliation, for investigating. */
    async since(accountId: string): Promise<Txn[]> {
      const recs = await reconcile.list(accountId);
      const lastOk = recs.find(r => r.diff === 0 || r.resolvedByTxId);
      return txns.list({ accountId, from: lastOk ? addDays(lastOk.date, 1) : undefined });
    },

    /** Explicitly book the difference as an adjustment for one owner. */
    async resolveWithAdjustment(recId: string, ownerId: string): Promise<Txn> {
      const rec = await db.get('reconciliations', recId);
      check(rec, 'Reconciliation not found');
      check(!rec.resolvedByTxId, 'Already resolved');
      check(rec.diff !== 0, 'Nothing to adjust');
      const t = await txns.add({
        type: 'adjustment', date: rec.date, accountId: rec.accountId, ownerId, amount: rec.diff,
        description: 'Reconciliation adjustment', notes: rec.note,
      });
      await db.put('reconciliations', { ...rec, resolvedByTxId: t.id });
      return t;
    },
  };

  // ================================================================ categories & lists
  const categories = {
    async list(opts: { scope?: CategoryScope; includeArchived?: boolean } = {}): Promise<Category[]> {
      return (await db.getAll('categories'))
        .sort((a, b) => a.order - b.order)
        .filter(c => (opts.includeArchived || !c.archived) && (!opts.scope || c.scope === opts.scope));
    },
    async add(name: string, type: CategoryType, scope: CategoryScope = 'personal'): Promise<Category> {
      name = name.trim();
      check(name, 'Name is required');
      check(!(await db.get('categories', name)), `Category "${name}" already exists`);
      const order = await db.count('categories');
      const c: Category = { name, type, scope, color: colorFor(order), order, archived: false };
      await db.add('categories', c);
      return c;
    },
    async update(name: string, patch: Partial<Omit<Category, 'name'>>) {
      const cur = await db.get('categories', name);
      check(cur, `Category "${name}" not found`);
      await db.put('categories', { ...cur, ...patch, name });
    },
    /** Rename everywhere (category, budgets, transactions) in one transaction. */
    async rename(from: string, to: string) {
      to = to.trim();
      check(to, 'Name is required');
      if (from === to) return;
      const tx = db.transaction(['categories', 'budgets', 'transactions'], 'readwrite');
      try {
        const cats = tx.objectStore('categories');
        const cur = await cats.get(from);
        check(cur, `Category "${from}" not found`);
        check(!(await cats.get(to)), `Category "${to}" already exists`);
        await cats.delete(from);
        await cats.put({ ...cur, name: to });
        const budgets = tx.objectStore('budgets');
        for (const b of await budgets.getAll()) {
          if (b.category === from) {
            await budgets.delete([b.ownerId, from]);
            await budgets.put({ ...b, category: to });
          }
        }
        const ts = tx.objectStore('transactions');
        const now = Date.now();
        for (const t of await ts.index('category').getAll(from)) await ts.put({ ...t, category: to, updatedAt: now });
        await tx.done;
      } catch (e) {
        try { tx.abort(); } catch { /* done */ }
        tx.done.catch(() => {});
        throw e;
      }
    },
    async remove(name: string): Promise<'deleted' | 'archived'> {
      if (await db.countFromIndex('transactions', 'category', name)) {
        await categories.update(name, { archived: true });
        return 'archived';
      }
      await db.delete('categories', name);
      for (const b of await db.getAll('budgets')) if (b.category === name) await db.delete('budgets', [b.ownerId, name]);
      return 'deleted';
    },
  };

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

  // ================================================================ budgets & settings
  const budgets = {
    async list(ownerId?: string): Promise<Budget[]> {
      const all = await db.getAll('budgets');
      return ownerId ? all.filter(b => b.ownerId === ownerId) : all;
    },
    async set(ownerId: string, category: string, monthly: Paise) {
      check(Number.isInteger(monthly) && monthly >= 0, 'Budget must be ≥ 0 paise');
      if (monthly === 0) return db.delete('budgets', [ownerId, category]);
      await db.put('budgets', { ownerId, category, monthly });
    },
  };

  const settings = {
    async get(): Promise<Settings> {
      const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
      for (const r of await db.getAll('settings')) out[r.key] = r.value;
      return out as unknown as Settings;
    },
    async set<K extends keyof Settings>(key: K, value: Settings[K]) {
      await db.put('settings', { key, value });
    },
  };

  /** Delete all transactions (lists, accounts, owners, budgets, settings kept). */
  async function clearEntries() {
    const tx = db.transaction(['transactions', 'legs', 'reconciliations', 'receipts'], 'readwrite');
    await Promise.all([
      tx.objectStore('transactions').clear(), tx.objectStore('legs').clear(),
      tx.objectStore('reconciliations').clear(), tx.objectStore('receipts').clear(), tx.done,
    ]);
  }

  // ================================================================ recurring schedules
  const recurring = {
    async list(): Promise<Recurring[]> {
      return (await db.getAll('recurring')).sort((a, b) =>
        Number(b.active) - Number(a.active) || (a.nextDate ?? '9').localeCompare(b.nextDate ?? '9'));
    },
    get: (id: string) => db.get('recurring', id),

    async add(input: { name: string; template: TxnInput; rule: Rule }): Promise<Recurring> {
      checkSchedule(input);
      const r: Recurring = {
        id: newId(), name: input.name.trim(), template: input.template, rule: input.rule,
        posted: 0, nextDate: firstDue(input.rule, 0), active: true, createdAt: Date.now(),
      };
      await db.add('recurring', r);
      return r;
    },

    /** Change a schedule. Already-posted entries are kept; a new start date restarts counting. */
    async update(id: string, patch: { name?: string; template?: TxnInput; rule?: Rule; active?: boolean }) {
      const cur = await db.get('recurring', id);
      check(cur, 'Schedule not found');
      const next: Recurring = { ...cur, ...patch, name: (patch.name ?? cur.name).trim() };
      checkSchedule(next);
      if (patch.rule && patch.rule.start !== cur.rule.start) next.posted = 0;
      next.nextDate = firstDue(next.rule, next.posted);
      await db.put('recurring', next);
      return next;
    },

    /** Deleting a schedule never deletes entries it already posted. */
    remove: (id: string) => db.delete('recurring', id),

    /**
     * Post every occurrence due on or before `today`. Idempotent: each occurrence
     * has a fixed id (rec:<schedule>:<date>), so a re-run or crash can't double-post.
     * Returns what was posted and any schedule that failed (e.g. its account was archived).
     */
    async runDue(on: ISODate = today()) {
      const posted: Txn[] = [];
      const failed: { id: string; name: string; error: string }[] = [];
      for (const r of await db.getAll('recurring')) {
        if (!r.active) continue;
        let k = r.posted;
        try {
          for (const date of dueDates(r.rule, k, on)) {
            const id = `rec:${r.id}:${date}`;
            if (!(await db.get('transactions', id))) {
              posted.push(await txns.add({ ...r.template, date, recurringId: r.id } as TxnInput, { id }));
            }
            k++;
          }
        } catch (e) {
          failed.push({ id: r.id, name: r.name, error: (e as Error).message });
        }
        if (k !== r.posted) await db.put('recurring', { ...r, posted: k, nextDate: firstDue(r.rule, k) });
      }
      return { posted, failed };
    },
  };

  function checkSchedule(r: { name: string; template: TxnInput; rule: Rule }) {
    check(r.name.trim(), 'Give the schedule a name');
    check(isISODate(r.rule.start), 'Invalid start date');
    check(!r.rule.end || (isISODate(r.rule.end) && r.rule.end >= r.rule.start), 'End date must be after the start');
    check(Number.isInteger(r.rule.interval) && r.rule.interval >= 1 && r.rule.interval <= 99, 'Repeat interval must be 1–99');
    check(r.template.type !== 'refund' && r.template.type !== 'opening', 'This entry type cannot repeat');
    validateShape({ ...r.template, date: r.rule.start, id: 'x', createdAt: 0, updatedAt: 0 } as Txn);
  }

  const firstDue = (rule: Rule, k: number): ISODate | null => {
    const d = occurrence(rule, k);
    return rule.end && d > rule.end ? null : d;
  };

  // ================================================================ receipt photos
  const receipts = {
    async put(txnId: string, blob: Blob) {
      check(await db.get('transactions', txnId), 'Transaction not found');
      check(blob.size <= 5 * 1024 * 1024, 'Photo is too large (max 5 MB)');
      await db.put('receipts', { txnId, blob, mime: blob.type || 'image/jpeg', createdAt: Date.now() });
    },
    get: (txnId: string) => db.get('receipts', txnId),
    remove: (txnId: string) => db.delete('receipts', txnId),
    count: () => db.count('receipts'),
  };

  // ================================================================ full snapshot (backup / restore)
  /** Everything except receipt photos, as plain JSON-safe data. */
  async function snapshot(): Promise<Snapshot> {
    const data = {} as Snapshot['data'];
    const tx = db.transaction(SNAPSHOT_STORES, 'readonly');
    for (const name of SNAPSHOT_STORES) (data as Record<string, unknown[]>)[name] = await tx.objectStore(name).getAll();
    await tx.done;
    return { format: SNAPSHOT_FORMAT, schema: db.version, createdAt: Date.now(), data };
  }

  /**
   * Replace all data with a snapshot, in one transaction: either everything is
   * restored or nothing changes. Receipt photos of entries that still exist are kept.
   */
  async function restoreSnapshot(snap: unknown): Promise<{ txns: number }> {
    const s = parseSnapshot(snap);
    const ids = new Set(s.data.transactions.map(t => t.id));
    const tx = db.transaction([...SNAPSHOT_STORES, 'receipts' as const], 'readwrite');
    for (const name of SNAPSHOT_STORES) {
      const store = tx.objectStore(name);
      await store.clear();
      for (const row of (s.data as Record<string, unknown[]>)[name] ?? []) await (store as unknown as { put(v: unknown): Promise<unknown> }).put(row);
    }
    const receiptStore = tx.objectStore('receipts');
    for (const key of await receiptStore.getAllKeys()) if (!ids.has(key)) await receiptStore.delete(key);
    await tx.done;
    return { txns: ids.size };
  }

  return { owners, accounts, txns, reports, reconcile, categories, lists, budgets, settings, recurring, receipts, clearEntries, snapshot, restoreSnapshot };
}

export type Repo = ReturnType<typeof createRepo>;

// ---------------------------------------------------------------- snapshot format

export const SNAPSHOT_FORMAT = 'expense-tracker-snapshot';
const SNAPSHOT_STORES = [
  'owners', 'accounts', 'transactions', 'legs', 'categories', 'lists',
  'budgets', 'reconciliations', 'settings', 'recurring',
] as const;

export interface Snapshot {
  format: typeof SNAPSHOT_FORMAT;
  /** Database schema version the data was taken from. */
  schema: number;
  createdAt: number;
  data: { [K in (typeof SNAPSHOT_STORES)[number]]: TrackerDB[K]['value'][] };
}

/** Validate an untrusted snapshot (from a file or the backup folder). */
export function parseSnapshot(raw: unknown): Snapshot {
  const s = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<Snapshot> | null;
  if (!s || s.format !== SNAPSHOT_FORMAT || typeof s.data !== 'object' || !s.data) throw new Error('Not an Expense Tracker backup file');
  if (typeof s.schema !== 'number' || s.schema > DB_VERSION) throw new Error('This backup is from a newer version of the app. Update the app first.');
  if (s.schema < DB_VERSION) throw new Error('This backup is from an older version of the app and cannot be restored directly.');
  for (const name of SNAPSHOT_STORES) {
    const rows = (s.data as Record<string, unknown>)[name];
    if (rows !== undefined && !Array.isArray(rows)) throw new Error(`Backup is damaged (${name})`);
  }
  if (!Array.isArray(s.data.transactions) || !Array.isArray(s.data.accounts) || !Array.isArray(s.data.owners)) throw new Error('Backup is damaged');
  return s as Snapshot;
}

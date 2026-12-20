import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openTrackerDB } from './schema';
import { createRepo, ValidationError, type Repo } from './repo';
import { OWNER, SEED_CATEGORIES } from './seed';
import type { Account, TxnInput } from './types';

let repo: Repo;
let A: Record<'hdfc' | 'iob' | 'cash' | 'card' | 'bizCash', Account>;
let n = 0;

beforeEach(async () => {
  repo = createRepo(await openTrackerDB(`repo-${++n}`));
  const all = await repo.accounts.list();
  const by = (name: string) => all.find(a => a.name === name)!;
  A = { hdfc: by('HDFC Savings'), iob: by('IOB Savings'), cash: by('Cash'), card: by('HDFC Credit Card'), bizCash: by('Business Cash') };
  await repo.accounts.update(A.card.id, { card: { limit: 50_000_00, statementDay: 5, dueDays: 20 } });
});

const base = { date: '2026-12-04', description: '', notes: '' };
const expense = (over: Partial<Extract<TxnInput, { type: 'expense' }>> = {}): TxnInput => ({
  ...base, type: 'expense', accountId: A.hdfc.id, ownerId: OWNER.me, amount: 443_00,
  category: 'Bike', description: 'Fuel', paymentMethod: 'UPI', ...over,
});
const income = (accountId: string, ownerId: string, amount: number, date = '2026-12-01'): Extract<TxnInput, { type: 'income' }> => ({
  ...base, date, type: 'income', accountId, ownerId, amount, source: 'Salary',
});
const bal = async (a: Account) => (await repo.accounts.balance(a.id)).balance;

describe('seed (v1 → v2 on fresh install)', () => {
  it('has owners, accounts, personal and business categories', async () => {
    expect((await repo.owners.list()).map(o => o.name)).toEqual(['Me', "Mother's Business", 'Family', 'Shared']);
    expect(A.card.type).toBe('credit_card');
    expect(A.bizCash.defaultOwnerId).toBe(OWNER.business);
    const personal = await repo.categories.list({ scope: 'personal' });
    expect(personal.map(c => c.name)).toEqual(SEED_CATEGORIES.map(([n]) => n));
    expect((await repo.categories.list({ scope: 'business' })).length).toBeGreaterThan(0);
    expect(await repo.lists.list('paymentMethod')).toHaveLength(5);
    expect((await repo.settings.get()).highValueThreshold).toBe(5000_00);
  });
});

describe('ownership: account balance vs owner balance', () => {
  it("keeps Mother's money out of my income while counting it in the bank total", async () => {
    await repo.txns.add(income(A.hdfc.id, OWNER.me, 25_000_00));
    await repo.txns.add({ ...income(A.iob.id, OWNER.business, 5_000_00), source: 'Business Sales', paymentMethod: 'UPI' });

    expect((await repo.reports.summary({ ownerId: OWNER.me })).income).toBe(25_000_00);
    expect((await repo.reports.summary({ ownerId: OWNER.business })).income).toBe(5_000_00);
    const { byAccount, byOwner } = await repo.reports.balances();
    expect(byAccount[A.hdfc.id].balance + byAccount[A.iob.id].balance).toBe(30_000_00);
    expect(byOwner[OWNER.me]).toBe(25_000_00);
    expect(byOwner[OWNER.business]).toBe(5_000_00);
  });

  it('splits one account across owners, and the shares reconcile to the balance', async () => {
    await repo.accounts.update(A.iob.id, {});
    const acc = await repo.accounts.add(
      { name: 'IOB Joint', institution: 'IOB', type: 'savings', holderOwnerId: OWNER.me, defaultOwnerId: OWNER.me, description: '' },
      [{ ownerId: OWNER.me, amount: 12_000_00, date: '2026-12-01' }, { ownerId: OWNER.business, amount: 8_000_00, date: '2026-12-01' }],
    );
    await repo.txns.add(expense({ accountId: acc.id, ownerId: OWNER.business, amount: 1_000_00, category: 'Packaging' }));
    const b = await repo.accounts.balance(acc.id);
    expect(b.balance).toBe(19_000_00);
    expect(b.byOwner).toEqual({ [OWNER.me]: 12_000_00, [OWNER.business]: 7_000_00 });
    expect(Object.values(b.byOwner).reduce((s, v) => s + v, 0)).toBe(b.balance);
    // opening balances are not income
    expect((await repo.reports.summary({ ownerId: OWNER.me })).income).toBe(0);
  });

  it('reallocation moves ownership inside an account and can be tracked as a loan', async () => {
    await repo.txns.add(income(A.iob.id, OWNER.business, 8_000_00));
    await repo.txns.add({
      ...base, type: 'reallocation', accountId: A.iob.id, fromOwnerId: OWNER.business, toOwnerId: OWNER.me,
      amount: 2_000_00, isLoan: true,
    });
    const b = await repo.accounts.balance(A.iob.id);
    expect(b.balance).toBe(8_000_00);
    expect(b.byOwner).toEqual({ [OWNER.business]: 6_000_00, [OWNER.me]: 2_000_00 });
    expect(await repo.reports.loans()).toEqual([{ from: OWNER.business, to: OWNER.me, amount: 2_000_00 }]);
    expect((await repo.reports.summary({ ownerId: OWNER.me })).income).toBe(0);

    await repo.txns.add({
      ...base, type: 'reallocation', accountId: A.iob.id, fromOwnerId: OWNER.me, toOwnerId: OWNER.business,
      amount: 2_000_00, isLoan: true,
    });
    expect(await repo.reports.loans()).toEqual([]);
  });
});

describe('transfers', () => {
  it('moves money between accounts without touching income or expense', async () => {
    await repo.txns.add(income(A.hdfc.id, OWNER.me, 25_000_00));
    const t = await repo.txns.add({
      ...base, type: 'transfer', fromAccountId: A.hdfc.id, toAccountId: A.iob.id, ownerId: OWNER.me, amount: 5_000_00,
    });
    expect(await bal(A.hdfc)).toBe(20_000_00);
    expect(await bal(A.iob)).toBe(5_000_00);
    expect(await repo.txns.legs(t.id)).toHaveLength(2);
    const s = await repo.reports.summary({ ownerId: OWNER.me });
    expect(s).toMatchObject({ income: 25_000_00, expense: 0 });
    expect((await repo.txns.list({ type: 'transfer', accountId: A.iob.id })).map(x => x.id)).toEqual([t.id]);
  });

  it('preserves ownership (business cash deposited into IOB stays business)', async () => {
    await repo.txns.add({ ...income(A.bizCash.id, OWNER.business, 3_000_00), paymentMethod: 'Cash' });
    await repo.txns.add({
      ...base, type: 'transfer', fromAccountId: A.bizCash.id, toAccountId: A.iob.id, ownerId: OWNER.business, amount: 3_000_00,
    });
    expect((await repo.accounts.balance(A.iob.id)).byOwner).toEqual({ [OWNER.business]: 3_000_00 });
    expect(await bal(A.bizCash)).toBe(0);
  });

  it('rejects same-account transfers and zero amounts', async () => {
    await expect(repo.txns.add({
      ...base, type: 'transfer', fromAccountId: A.hdfc.id, toAccountId: A.hdfc.id, ownerId: OWNER.me, amount: 1,
    })).rejects.toBeInstanceOf(ValidationError);
    await expect(repo.txns.add(expense({ amount: 0 }))).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('credit card', () => {
  it('purchase is one expense; bill payment is not another expense', async () => {
    await repo.txns.add(income(A.hdfc.id, OWNER.me, 25_000_00));
    await repo.txns.add(expense({ accountId: A.card.id, category: 'Groceries', amount: 1_000_00, date: '2026-12-02' }));

    let c = await repo.accounts.cardStatus(A.card.id, '2026-12-03');
    expect(c).toMatchObject({ outstanding: 1_000_00, available: 49_000_00 });

    await repo.txns.add({
      ...base, date: '2026-12-10', type: 'transfer', fromAccountId: A.hdfc.id, toAccountId: A.card.id,
      ownerId: OWNER.me, amount: 1_000_00, description: 'Card bill',
    });
    c = await repo.accounts.cardStatus(A.card.id, '2026-12-10');
    expect(c).toMatchObject({ outstanding: 0, available: 50_000_00, statementDate: '2026-12-05', dueDate: '2026-12-25' });
    expect(c.statementAmount).toBe(1_000_00);
    expect(c.dueAmount).toBe(0);
    expect(await bal(A.hdfc)).toBe(24_000_00);
    const s = await repo.reports.summary({ ownerId: OWNER.me });
    expect(s.expense).toBe(1_000_00);
    expect(s.byCategory).toEqual({ Groceries: 1_000_00 });
  });

  it('computes the statement bill and what is still due', async () => {
    await repo.txns.add(expense({ accountId: A.card.id, amount: 3_000_00, date: '2026-11-20' }));
    await repo.txns.add(expense({ accountId: A.card.id, amount: 500_00, date: '2026-12-06' })); // next cycle
    await repo.txns.add({
      ...base, date: '2026-12-08', type: 'transfer', fromAccountId: A.hdfc.id, toAccountId: A.card.id,
      ownerId: OWNER.me, amount: 1_000_00,
    });
    const c = await repo.accounts.cardStatus(A.card.id, '2026-12-08');
    expect(c).toMatchObject({ statementAmount: 3_000_00, paidSinceStatement: 1_000_00, dueAmount: 2_000_00, outstanding: 2_500_00 });
  });
});

describe('refunds', () => {
  it('restores the account and reduces the category expense', async () => {
    const e = await repo.txns.add(expense({ accountId: A.card.id, category: 'Shopping', amount: 2_000_00 }));
    await repo.txns.add({ ...base, type: 'refund', refundOf: e.id, amount: 500_00 });
    expect((await repo.accounts.cardStatus(A.card.id, '2026-12-04')).outstanding).toBe(1_500_00);
    const s = await repo.reports.summary({ ownerId: OWNER.me });
    expect(s.expense).toBe(1_500_00);
    expect(s.byCategory.Shopping).toBe(1_500_00);
  });

  it('cannot exceed the original, and blocks deleting the original', async () => {
    const e = await repo.txns.add(expense({ amount: 1_000_00 }));
    await repo.txns.add({ ...base, type: 'refund', refundOf: e.id, amount: 600_00 });
    await expect(repo.txns.add({ ...base, type: 'refund', refundOf: e.id, amount: 500_00 }))
      .rejects.toThrow('cannot exceed');
    await expect(repo.txns.remove(e.id)).rejects.toThrow('refunds');
    await expect(repo.txns.update(e.id, expense({ amount: 100_00 }))).rejects.toThrow('already refunded');
  });
});

describe('editing and deleting', () => {
  it('re-posts legs atomically when a transaction changes', async () => {
    const t = await repo.txns.add(expense({ amount: 1_000_00 }));
    await repo.txns.update(t.id, {
      ...base, type: 'transfer', fromAccountId: A.hdfc.id, toAccountId: A.iob.id, ownerId: OWNER.me, amount: 700_00,
    });
    expect(await bal(A.hdfc)).toBe(-700_00);
    expect(await bal(A.iob)).toBe(700_00);
    expect(await repo.txns.legs(t.id)).toHaveLength(2);
    expect((await repo.txns.get(t.id))?.createdAt).toBe(t.createdAt);

    await repo.txns.remove(t.id);
    expect(await bal(A.hdfc)).toBe(0);
    expect(await repo.txns.legs(t.id)).toHaveLength(0);
  });

  it('a failed update leaves the old transaction intact', async () => {
    const t = await repo.txns.add(expense({ amount: 1_000_00 }));
    await expect(repo.txns.update(t.id, expense({ accountId: 'nope' }))).rejects.toBeInstanceOf(ValidationError);
    expect(await bal(A.hdfc)).toBe(-1_000_00);
    expect((await repo.txns.get(t.id))?.amount).toBe(1_000_00);
  });
});

describe('duplicates and references', () => {
  it('rejects a reused reference number and flags likely duplicates', async () => {
    await repo.txns.add(expense({ reference: 'UPI123' }));
    await expect(repo.txns.add(expense({ reference: 'UPI123' }))).rejects.toThrow('already used');
    expect(await repo.txns.findDuplicates(expense())).toHaveLength(1);
    expect(await repo.txns.findDuplicates(expense({ amount: 1 }))).toHaveLength(0);
    await repo.txns.add(expense({ reference: '' })); // blank reference is not unique-checked
    await repo.txns.add(expense({ reference: '  ' }));
  });
});

describe('accounts', () => {
  it('archives used accounts, deletes unused, blocks new entries on archived', async () => {
    await repo.txns.add(expense());
    expect(await repo.accounts.remove(A.hdfc.id)).toBe('archived');
    expect(await repo.accounts.remove(A.cash.id)).toBe('deleted');
    await expect(repo.txns.add(expense())).rejects.toThrow('archived');
    expect((await repo.accounts.list()).some(a => a.id === A.hdfc.id)).toBe(false);
    expect(await bal(A.hdfc)).toBe(-443_00); // history kept
  });

  it('validates credit card details', async () => {
    await expect(repo.accounts.add({
      name: 'X', institution: '', type: 'credit_card', holderOwnerId: OWNER.me, defaultOwnerId: OWNER.me,
      description: '', card: { limit: 1, statementDay: 31, dueDays: 20 },
    })).rejects.toThrow('Statement day');
  });
});

describe('filters', () => {
  it('filters by account, owner, account type, category, type and text', async () => {
    await repo.txns.add(expense({ description: 'Fuel' }));
    await repo.txns.add(expense({ accountId: A.card.id, category: 'Shopping', description: 'Shirt' }));
    await repo.txns.add({ ...income(A.iob.id, OWNER.business, 100_00), description: 'Sale' });
    expect(await repo.txns.list({ accountId: A.card.id })).toHaveLength(1);
    expect(await repo.txns.list({ accountType: 'credit_card' })).toHaveLength(1);
    expect(await repo.txns.list({ ownerId: OWNER.business })).toHaveLength(1);
    expect(await repo.txns.list({ category: 'Bike' })).toHaveLength(1);
    expect(await repo.txns.list({ type: ['income', 'expense'] })).toHaveLength(3);
    expect((await repo.txns.list({ search: 'shi' }))[0].description).toBe('Shirt');
    expect(await repo.txns.list({ from: '2026-12-05' })).toHaveLength(0);
  });
});

describe('reconciliation', () => {
  it('records differences without changing data, and resolves only on request', async () => {
    await repo.txns.add(income(A.hdfc.id, OWNER.me, 10_000_00));
    const rec = await repo.reconcile.record(A.hdfc.id, 9_800_00, '2026-12-05', 'bank fee?');
    expect(rec).toMatchObject({ computed: 10_000_00, diff: -200_00 });
    expect(await bal(A.hdfc)).toBe(10_000_00); // untouched
    expect(await repo.reconcile.since(A.hdfc.id)).toHaveLength(1);

    const adj = await repo.reconcile.resolveWithAdjustment(rec.id, OWNER.me);
    expect(adj).toMatchObject({ type: 'adjustment', amount: -200_00 });
    expect(await bal(A.hdfc)).toBe(9_800_00);
    expect((await repo.reports.summary({ ownerId: OWNER.me })).expense).toBe(0); // adjustments aren't expenses
    await expect(repo.reconcile.resolveWithAdjustment(rec.id, OWNER.me)).rejects.toThrow('Already');
  });
});

describe('reports', () => {
  it('monthly and daily (business cash vs UPI)', async () => {
    await repo.txns.add({ ...income(A.bizCash.id, OWNER.business, 1_000_00, '2026-12-10'), paymentMethod: 'Cash' });
    await repo.txns.add({ ...income(A.iob.id, OWNER.business, 2_000_00, '2026-12-10'), paymentMethod: 'UPI' });
    await repo.txns.add(expense({ ownerId: OWNER.business, accountId: A.bizCash.id, amount: 300_00, date: '2026-12-10', category: 'Packaging' }));
    await repo.txns.add(expense({ amount: 100_00, date: '2026-11-03' }));
    const [day] = await repo.reports.daily({ ownerId: OWNER.business });
    expect(day).toMatchObject({ date: '2026-12-10', income: 3_000_00, expense: 300_00, incomeByMethod: { Cash: 1_000_00, UPI: 2_000_00 } });
    expect(await repo.reports.monthly({ ownerId: OWNER.me })).toEqual([{ month: '2026-11', income: 0, expense: 100_00, net: -100_00 }]);
  });
});

describe('categories, budgets, misc (ported from v1)', () => {
  it('renames across transactions and budgets', async () => {
    const t = await repo.txns.add(expense({ category: 'Bike' }));
    await repo.budgets.set(OWNER.me, 'Bike', 500_00);
    await repo.categories.rename('Bike', 'Vehicle');
    expect((await repo.txns.get(t.id))?.category).toBe('Vehicle');
    expect(await repo.budgets.list(OWNER.me)).toEqual([{ ownerId: OWNER.me, category: 'Vehicle', monthly: 500_00 }]);
    await expect(repo.categories.rename('Vehicle', 'Rent')).rejects.toBeInstanceOf(ValidationError);
  });

  it('archives used categories; budgets are per owner', async () => {
    await repo.txns.add(expense({ category: 'Bike' }));
    expect(await repo.categories.remove('Bike')).toBe('archived');
    expect(await repo.categories.remove('Medical')).toBe('deleted');
    await repo.budgets.set(OWNER.business, 'Packaging', 1_000_00);
    expect(await repo.budgets.list(OWNER.me)).toEqual([]);
    await repo.budgets.set(OWNER.business, 'Packaging', 0);
    expect(await repo.budgets.list()).toEqual([]);
  });

  it('quick-add suggestions remember account and owner', async () => {
    await repo.txns.add(expense({ date: '2026-12-01', amount: 400_00 }));
    await repo.txns.add(expense({ date: '2026-12-05', description: 'fuel', amount: 450_00, accountId: A.card.id }));
    const [s] = await repo.txns.suggestions();
    expect(s).toMatchObject({ description: 'fuel', amount: 450_00, accountId: A.card.id, ownerId: OWNER.me });
  });

  it('custom owners and clearEntries', async () => {
    const o = await repo.owners.add('Brother', 'family');
    await repo.txns.add(income(A.cash.id, o.id, 100_00));
    expect(await repo.owners.remove(o.id)).toBe('archived');
    await repo.clearEntries();
    expect(await repo.txns.count()).toBe(0);
    expect((await repo.reports.balances()).byOwner).toEqual({});
  });
});

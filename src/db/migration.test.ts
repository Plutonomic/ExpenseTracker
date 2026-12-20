import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { openDB } from 'idb';
import { openTrackerDB } from './schema';
import { createRepo } from './repo';
import { OWNER } from './seed';

describe('migration v1 → v2', () => {
  it('converts expenses, income and budgets into the ledger', async () => {
    const name = 'migrate-1';
    // A v1 database with data, as Phase 1 builds would have it.
    const v1 = await openTrackerDB(name, 1);
    const raw = v1 as unknown as Awaited<ReturnType<typeof openDB>>;
    await raw.put('expenses', {
      id: 'e1', date: '2026-12-04', description: 'Fuel', category: 'Bike', paymentMethod: 'UPI',
      amount: 443_00, account: 'IOB', notes: '', createdAt: 1, updatedAt: 1,
    });
    await raw.put('expenses', {
      id: 'e2', date: '2026-12-05', description: 'Odd', category: 'Miscellaneous', paymentMethod: 'Cash',
      amount: 10_00, account: 'Wallet X', notes: '', createdAt: 2, updatedAt: 2,
    });
    await raw.put('income', {
      id: 'i1', date: '2026-12-01', source: 'Salary', description: 'Nov', amount: 18_460_00,
      account: 'HDFC', notes: '', createdAt: 3, updatedAt: 3,
    });
    await raw.put('budgets', { category: 'Rent', monthly: 7_500_00 });
    v1.close();

    const repo = createRepo(await openTrackerDB(name));
    const accounts = await repo.accounts.list();
    const by = (n: string) => accounts.find(a => a.name === n)!;
    expect(accounts.map(a => a.name)).toEqual(
      ['HDFC Savings', 'IOB Savings', 'Cash', 'Other', 'HDFC Credit Card', 'Business Cash', 'Wallet X']);

    const e1 = await repo.txns.get('e1');
    expect(e1).toMatchObject({ type: 'expense', amount: 443_00, accountId: by('IOB Savings').id, ownerId: OWNER.me });
    expect((await repo.accounts.balance(by('IOB Savings').id)).balance).toBe(-443_00);
    expect((await repo.accounts.balance(by('HDFC Savings').id)).balance).toBe(18_460_00);
    expect((await repo.txns.get('e2'))?.accountId).toBe(by('Wallet X').id);

    const s = await repo.reports.summary({ ownerId: OWNER.me });
    expect(s).toMatchObject({ income: 18_460_00, expense: 453_00 });
    expect(await repo.budgets.list()).toEqual([{ ownerId: OWNER.me, category: 'Rent', monthly: 7_500_00 }]);
    expect((await repo.lists.list('incomeSource')).map(i => i.name)).toContain('Business Sales');
  });
});

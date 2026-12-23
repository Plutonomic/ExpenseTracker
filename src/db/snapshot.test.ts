import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { openTrackerDB } from './schema';
import { createRepo, parseSnapshot } from './repo';
import { OWNER } from './seed';

let n = 0;
const fresh = async () => createRepo(await openTrackerDB(`snap-${++n}`));

async function sample() {
  const repo = await fresh();
  const hdfc = (await repo.accounts.list()).find(a => a.name === 'HDFC Savings')!;
  await repo.txns.add({ type: 'income', date: '2026-12-01', description: 'Salary', notes: '', amount: 50_000_00, accountId: hdfc.id, ownerId: OWNER.me, source: 'Salary' });
  const shop = await repo.txns.add({ type: 'expense', date: '2026-12-03', description: 'Shoes', notes: '', amount: 2_000_00, accountId: hdfc.id, ownerId: OWNER.me, category: 'Shopping' });
  await repo.txns.add({ type: 'refund', date: '2026-12-05', description: '', notes: '', refundOf: shop.id, amount: 500_00 });
  await repo.budgets.set(OWNER.me, 'Shopping', 3_000_00);
  await repo.settings.set('accent', 'green');
  await repo.recurring.add({ name: 'Rent', template: { type: 'expense', date: '2026-12-05', description: 'Rent', notes: '', amount: 10_000_00, accountId: hdfc.id, ownerId: OWNER.me, category: 'Rent' }, rule: { freq: 'monthly', interval: 1, start: '2027-01-05' } });
  return { repo, hdfc };
}

describe('snapshot backup and restore', () => {
  it('restores everything into a freshly installed app', async () => {
    const { repo, hdfc } = await sample();
    const snap = JSON.parse(JSON.stringify(await repo.snapshot())); // as written to / read from the file

    const reinstalled = await fresh();
    const { txns } = await reinstalled.restoreSnapshot(snap);
    expect(txns).toBe(3);
    expect(await reinstalled.accounts.balance(hdfc.id)).toEqual(await repo.accounts.balance(hdfc.id));
    expect(await reinstalled.reports.summary({ ownerId: OWNER.me })).toEqual(await repo.reports.summary({ ownerId: OWNER.me }));
    expect(await reinstalled.budgets.list(OWNER.me)).toEqual(await repo.budgets.list(OWNER.me));
    expect((await reinstalled.settings.get()).accent).toBe('green');
    expect(await reinstalled.recurring.list()).toHaveLength(1);
  });

  it('replaces existing data instead of mixing, and is repeatable', async () => {
    const { repo } = await sample();
    const snap = await repo.snapshot();
    const other = await fresh();
    const acc = (await other.accounts.list())[0];
    await other.txns.add({ type: 'expense', date: '2026-11-01', description: 'Old', notes: '', amount: 1_00, accountId: acc.id, ownerId: OWNER.me, category: 'Shopping' });
    await other.restoreSnapshot(snap);
    await other.restoreSnapshot(snap);
    expect((await other.txns.list()).map(t => t.description).sort()).toEqual(['', 'Salary', 'Shoes']);
  });

  it('rejects files that are not backups, and leaves data untouched', async () => {
    const { repo } = await sample();
    expect(() => parseSnapshot('{"hello":1}')).toThrow('Not an Expense Tracker backup');
    expect(() => parseSnapshot({ format: 'expense-tracker-snapshot', schema: 99, createdAt: 0, data: {} })).toThrow('newer version');
    await expect(repo.restoreSnapshot({ format: 'expense-tracker-snapshot', schema: 3, createdAt: 0, data: { transactions: 'x' } })).rejects.toThrow('damaged');
    expect(await repo.txns.count()).toBe(3);
  });
});

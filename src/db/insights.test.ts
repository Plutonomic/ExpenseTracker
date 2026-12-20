import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openTrackerDB } from './schema';
import { budgetLevel, createRepo, type Repo } from './repo';
import { OWNER } from './seed';
import { checkBudgetAlert } from '../lib/alerts';
import type { Account, TxnInput } from './types';

let repo: Repo;
let hdfc: Account;
let n = 0;
beforeEach(async () => {
  repo = createRepo(await openTrackerDB(`insights-${++n}`));
  hdfc = (await repo.accounts.list()).find(a => a.name === 'HDFC Savings')!;
});

const spend = (category: string, amount: number, date = '2026-12-05', ownerId: string = OWNER.me): TxnInput => ({
  type: 'expense', date, category, amount, accountId: hdfc.id, ownerId, description: category, notes: '',
});

describe('budgetLevel', () => {
  it('uses the near-limit threshold and >100% for over', () => {
    expect(budgetLevel(0.5, 0.8)).toBe('within');
    expect(budgetLevel(0.8, 0.8)).toBe('near');
    expect(budgetLevel(1, 0.8)).toBe('near'); // exactly at budget is not over
    expect(budgetLevel(1.01, 0.8)).toBe('over');
  });
});

describe('budgetStatus', () => {
  it('reports budget vs actual per owner, with unbudgeted spending and refunds netted', async () => {
    await repo.budgets.set(OWNER.me, 'Shopping', 2_000_00);
    await repo.budgets.set(OWNER.me, 'Rent', 7_500_00);
    await repo.budgets.set(OWNER.business, 'Packaging', 1_000_00);
    const shoes = await repo.txns.add(spend('Shopping', 2_500_00));
    await repo.txns.add({ type: 'refund', date: '2026-12-06', refundOf: shoes.id, amount: 300_00, description: '', notes: '' });
    await repo.txns.add(spend('Rent', 7_500_00));
    await repo.txns.add(spend('Bike', 443_00));
    await repo.txns.add(spend('Shopping', 9_999_00, '2026-11-30')); // other month
    await repo.txns.add(spend('Packaging', 900_00, '2026-12-05', OWNER.business)); // other owner

    const r = await repo.reports.budgetStatus(OWNER.me, '2026-12');
    expect(r.rows.map(x => [x.category, x.spent, x.status])).toEqual([
      ['Shopping', 2_200_00, 'over'],
      ['Rent', 7_500_00, 'near'],
    ]);
    expect(r.unbudgeted).toEqual([{ category: 'Bike', spent: 443_00 }]);
    expect(r.total).toEqual({ budget: 9_500_00, spent: 9_700_00 });

    const biz = await repo.reports.budgetStatus(OWNER.business, '2026-12');
    expect(biz.rows[0]).toMatchObject({ category: 'Packaging', spent: 900_00, status: 'near' });
  });
});

describe('typeSplit and lastMonths', () => {
  it('splits by category type and fills empty months', async () => {
    await repo.txns.add(spend('Rent', 7_500_00));
    await repo.txns.add(spend('Shopping', 1_000_00));
    await repo.txns.add(spend('Investment', 1_500_00));
    await repo.txns.add(spend('Bike', 100_00, '2026-10-02'));
    expect(await repo.reports.typeSplit({ from: '2026-12-01', to: '2026-12-31', ownerId: OWNER.me }))
      .toEqual({ Essential: 7_500_00, 'Non-Essential': 1_000_00, Investment: 1_500_00 });
    const months = await repo.reports.lastMonths(4, '2026-12', OWNER.me);
    expect(months.map(m => [m.month, m.expense])).toEqual([
      ['2026-09', 0], ['2026-10', 100_00], ['2026-11', 0], ['2026-12', 10_000_00],
    ]);
    const jan = await repo.reports.lastMonths(2, '2027-01');
    expect(jan.map(m => m.month)).toEqual(['2026-12', '2027-01']);
  });
});

describe('budget alerts', () => {
  it('fires once per level per month', async () => {
    await repo.budgets.set(OWNER.me, 'Shopping', 1_000_00);
    await repo.txns.add(spend('Shopping', 500_00));
    expect(await checkBudgetAlert(repo, OWNER.me, 'Shopping', '2026-12-05')).toBeNull();

    await repo.txns.add(spend('Shopping', 350_00));
    const near = await checkBudgetAlert(repo, OWNER.me, 'Shopping', '2026-12-05');
    expect(near).toMatchObject({ level: 'near', title: 'Near budget: Shopping' });
    expect(await checkBudgetAlert(repo, OWNER.me, 'Shopping', '2026-12-05')).toBeNull(); // not again

    await repo.txns.add(spend('Shopping', 200_00));
    const over = await checkBudgetAlert(repo, OWNER.me, 'Shopping', '2026-12-05');
    expect(over?.level).toBe('over');
    expect(over?.body).toContain('105%');

    await repo.txns.add(spend('Shopping', 900_00, '2027-01-03'));
    expect((await checkBudgetAlert(repo, OWNER.me, 'Shopping', '2027-01-03'))?.level).toBe('near');
    expect(await checkBudgetAlert(repo, OWNER.me, 'Bike', '2026-12-05')).toBeNull(); // no budget
  });
});

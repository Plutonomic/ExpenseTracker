import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openTrackerDB } from './schema';
import { createRepo, ValidationError, type Repo } from './repo';
import { SEED_CATEGORIES } from './seed';
import type { NewExpense } from './types';

let repo: Repo;
let n = 0;

beforeEach(async () => {
  repo = createRepo(await openTrackerDB(`test-${++n}`)); // fresh DB per test
});

const exp = (over: Partial<NewExpense> = {}): NewExpense => ({
  date: '2026-12-04', description: 'Fuel', category: 'Bike', paymentMethod: 'UPI',
  amount: 443_00, account: 'IOB', notes: '', ...over,
});

describe('seed', () => {
  it('creates the workbook categories, lists and settings', async () => {
    const cats = await repo.categories.list();
    expect(cats.map(c => c.name)).toEqual(SEED_CATEGORIES.map(([n]) => n));
    expect(cats.find(c => c.name === 'Investment')?.type).toBe('Investment');
    expect((await repo.lists.list('paymentMethod')).map(i => i.name)).toContain('UPI');
    expect((await repo.settings.get()).highValueThreshold).toBe(5000_00);
  });
});

describe('expenses', () => {
  it('adds, reads, updates and removes', async () => {
    const e = await repo.expenses.add(exp({ description: '  Fuel  ' }));
    expect(e.id).toBeTruthy();
    expect(e.description).toBe('Fuel');
    expect(await repo.expenses.get(e.id)).toEqual(e);

    await new Promise(r => setTimeout(r, 2));
    const u = await repo.expenses.update(e.id, { amount: 500_00 });
    expect(u.amount).toBe(500_00);
    expect(u.createdAt).toBe(e.createdAt);
    expect(u.updatedAt).toBeGreaterThan(e.updatedAt);

    await repo.expenses.remove(e.id);
    expect(await repo.expenses.get(e.id)).toBeUndefined();
  });

  it('rejects bad input', async () => {
    await expect(repo.expenses.add(exp({ amount: 0 }))).rejects.toBeInstanceOf(ValidationError);
    await expect(repo.expenses.add(exp({ amount: 10.5 }))).rejects.toBeInstanceOf(ValidationError);
    await expect(repo.expenses.add(exp({ date: '04-12-2026' }))).rejects.toBeInstanceOf(ValidationError);
    await expect(repo.expenses.add(exp({ category: '' }))).rejects.toBeInstanceOf(ValidationError);
    const e = await repo.expenses.add(exp());
    await expect(repo.expenses.update(e.id, { amount: -1 })).rejects.toBeInstanceOf(ValidationError);
    expect((await repo.expenses.get(e.id))?.amount).toBe(443_00); // unchanged
  });

  it('lists newest first and filters by date range', async () => {
    await repo.expenses.add(exp({ date: '2026-11-30', description: 'a' }));
    await repo.expenses.add(exp({ date: '2026-12-06', description: 'b' }));
    await repo.expenses.add(exp({ date: '2026-12-01', description: 'c' }));
    expect((await repo.expenses.list()).map(e => e.description)).toEqual(['b', 'c', 'a']);
    const dec = await repo.expenses.list({ from: '2026-12-01', to: '2026-12-31' });
    expect(dec.map(e => e.description)).toEqual(['b', 'c']);
  });

  it('duplicates without copying id or receipt', async () => {
    const e = await repo.expenses.add(exp({ receiptPath: 'r.jpg' }));
    const d = await repo.expenses.duplicate(e.id, '2026-12-10');
    expect(d.id).not.toBe(e.id);
    expect(d.date).toBe('2026-12-10');
    expect(d.receiptPath).toBeUndefined();
    expect(d.amount).toBe(e.amount);
  });

  it('suggests recent distinct descriptions with their last-used fields', async () => {
    await repo.expenses.add(exp({ date: '2026-12-01', description: 'Fuel', amount: 400_00 }));
    await repo.expenses.add(exp({ date: '2026-12-05', description: 'fuel', amount: 450_00 }));
    await repo.expenses.add(exp({ date: '2026-12-02', description: 'Kool', category: 'Outside Foods' }));
    const s = await repo.expenses.suggestions();
    expect(s.map(x => x.description)).toEqual(['fuel', 'Kool']);
    expect(s[0].amount).toBe(450_00);
  });
});

describe('categories', () => {
  it('renames across expenses and budgets atomically', async () => {
    const e = await repo.expenses.add(exp({ category: 'Bike' }));
    await repo.budgets.set('Bike', 500_00);
    await repo.categories.rename('Bike', 'Vehicle');
    expect((await repo.expenses.get(e.id))?.category).toBe('Vehicle');
    expect(await repo.budgets.list()).toEqual([{ category: 'Vehicle', monthly: 500_00 }]);
    expect((await repo.categories.list()).some(c => c.name === 'Bike')).toBe(false);
  });

  it('refuses to rename onto an existing name', async () => {
    await expect(repo.categories.rename('Bike', 'Rent')).rejects.toBeInstanceOf(ValidationError);
    expect((await repo.categories.list()).some(c => c.name === 'Bike')).toBe(true);
  });

  it('archives a used category instead of deleting it', async () => {
    await repo.expenses.add(exp({ category: 'Bike' }));
    expect(await repo.categories.remove('Bike')).toBe('archived');
    expect(await repo.categories.remove('Medical')).toBe('deleted');
    const visible = (await repo.categories.list()).map(c => c.name);
    expect(visible).not.toContain('Bike');
    expect((await repo.categories.list(true)).map(c => c.name)).toContain('Bike');
  });

  it('adds beyond the old 17-category limit', async () => {
    await repo.categories.add('Pets', 'Essential');
    expect(await repo.categories.list()).toHaveLength(18);
    await expect(repo.categories.add('Pets', 'Essential')).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('income, budgets, settings', () => {
  it('stores income', async () => {
    const i = await repo.income.add({
      date: '2026-12-01', source: 'Salary', description: 'Nov salary', amount: 18460_00, account: 'HDFC', notes: '',
    });
    expect(await repo.income.list()).toEqual([i]);
  });

  it('a zero budget removes it', async () => {
    await repo.budgets.set('Rent', 7500_00);
    await repo.budgets.set('Rent', 0);
    expect(await repo.budgets.list()).toEqual([]);
  });

  it('persists settings', async () => {
    await repo.settings.set('nearLimitPct', 0.9);
    expect((await repo.settings.get()).nearLimitPct).toBe(0.9);
  });

  it('clearEntries keeps lists', async () => {
    await repo.expenses.add(exp());
    await repo.clearEntries();
    expect(await repo.expenses.count()).toBe(0);
    expect((await repo.categories.list()).length).toBe(17);
  });
});

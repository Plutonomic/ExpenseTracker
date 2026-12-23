import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import readXlsxFile from 'read-excel-file/universal';
import { openTrackerDB } from '../db/schema';
import { createRepo, type Repo } from '../db/repo';
import { OWNER } from '../db/seed';
import type { Account } from '../db/types';
import { buildSheets, toCsv, toXlsx } from './export';
import { importWorkbook } from './import';
import { parseWorkbook, toISODate, type Cell, type RawSheet } from './parse';
import { SHEET } from './layout';

let n = 0;
const fresh = async () => createRepo(await openTrackerDB(`excel-${++n}`));
const base = { description: '', notes: '' };

async function seed(repo: Repo) {
  const all = await repo.accounts.list();
  const by = (name: string) => all.find(a => a.name === name)!;
  const [hdfc, iob, card] = [by('HDFC Savings'), by('IOB Savings'), by('HDFC Credit Card')];
  await repo.accounts.update(card.id, { card: { limit: 50_000_00, statementDay: 5, dueDays: 20 } });
  const wallet = await repo.accounts.add(
    { name: 'Joint Wallet', institution: 'Paytm', type: 'wallet', holderOwnerId: OWNER.me, defaultOwnerId: OWNER.me, description: 'x' },
    [{ ownerId: OWNER.me, amount: 1_000_00, date: '2026-11-01' }, { ownerId: OWNER.family, amount: 500_00, date: '2026-11-01' }],
  );
  await repo.txns.add({ ...base, type: 'income', date: '2026-12-01', accountId: hdfc.id, ownerId: OWNER.me, amount: 25_000_00, source: 'Salary', description: 'Salary, Dec' });
  await repo.txns.add({ ...base, type: 'income', date: '2026-12-02', accountId: iob.id, ownerId: OWNER.business, amount: 5_000_00, source: 'Business Sales', paymentMethod: 'UPI' });
  await repo.txns.add({ ...base, type: 'transfer', date: '2026-12-03', fromAccountId: hdfc.id, toAccountId: iob.id, ownerId: OWNER.me, amount: 5_000_00 });
  const shop = await repo.txns.add({ ...base, type: 'expense', date: '2026-12-04', accountId: card.id, ownerId: OWNER.me, amount: 2_000_00, category: 'Shopping', description: 'Shoes "sale"', reference: 'UPI-1' });
  await repo.txns.add({ ...base, type: 'refund', date: '2026-12-06', refundOf: shop.id, amount: 500_00 });
  await repo.txns.add({ ...base, type: 'transfer', date: '2026-12-10', fromAccountId: hdfc.id, toAccountId: card.id, ownerId: OWNER.me, amount: 1_500_00, description: 'Card bill' });
  await repo.txns.add({ ...base, type: 'reallocation', date: '2026-12-11', accountId: iob.id, fromOwnerId: OWNER.business, toOwnerId: OWNER.me, amount: 1_000_00, isLoan: true });
  await repo.txns.add({ ...base, type: 'adjustment', date: '2026-12-12', accountId: hdfc.id, ownerId: OWNER.me, amount: -50_00, description: 'Bank fee' });
  await repo.owners.add('Brother', 'family');
  await repo.categories.add('Pets', 'Essential');
  await repo.budgets.set(OWNER.me, 'Shopping', 3_000_00);
  return { hdfc, iob, card, wallet };
}

/** Balances keyed by names, so two databases can be compared. */
async function snapshot(repo: Repo) {
  const accounts = await repo.accounts.list(true);
  const owners = await repo.owners.list(true);
  const name = (id: string, list: { id: string; name: string }[]) => list.find(x => x.id === id)?.name;
  const { byAccount, byOwner } = await repo.reports.balances();
  const acc: Record<string, unknown> = {};
  for (const a of accounts) {
    const b = byAccount[a.id];
    if (!b) continue;
    acc[a.name] = { balance: b.balance, owners: Object.fromEntries(Object.entries(b.byOwner).filter(([, v]) => v).map(([k, v]) => [name(k, owners), v])) };
  }
  const own = Object.fromEntries(Object.entries(byOwner).filter(([, v]) => v).map(([k, v]) => [name(k, owners), v]));
  const me = await repo.reports.summary({ ownerId: OWNER.me });
  const card = accounts.find(a => a.type === 'credit_card' && a.name === 'HDFC Credit Card')!;
  return { acc, own, me, card: await repo.accounts.cardStatus(card.id, '2026-12-20'), count: await repo.txns.count() };
}

async function exportFile(repo: Repo) {
  const blob = await toXlsx(await buildSheets(repo));
  return (await readXlsxFile(await blob.arrayBuffer())) as RawSheet[];
}

describe('export → import round trip', () => {
  let src: Repo;
  beforeEach(async () => { src = await fresh(); await seed(src); });

  it('restores every balance, owner split and report into an empty app', async () => {
    const sheets = await exportFile(src);
    expect(sheets.map(s => s.sheet)).toContain(SHEET.transactions);
    const parsed = parseWorkbook(sheets);
    expect(parsed.kind).toBe('app');
    expect(parsed.issues).toEqual([]);

    const dst = await fresh();
    const res = await importWorkbook(dst, parsed);
    expect(res.failed).toEqual([]);
    expect(res.added).toBe(await src.txns.count());
    expect(res.created.accounts).toEqual(['Joint Wallet']);
    expect(res.created.owners).toEqual(['Brother']);
    expect(res.created.categories).toEqual(['Pets']);
    expect(await snapshot(dst)).toEqual(await snapshot(src));
  });

  it('re-importing the same file changes nothing', async () => {
    const parsed = parseWorkbook(await exportFile(src));
    const before = await snapshot(src);
    const res = await importWorkbook(src, parsed);
    expect(res).toMatchObject({ added: 0, updated: 0, failed: [] });
    expect(res.skipped).toBe(before.count);
    expect(await snapshot(src)).toEqual(before);
  });

  it('has no ID column; an edited row comes back as a new entry, the original is kept', async () => {
    const sheets = await exportFile(src);
    const tx = sheets.find(s => s.sheet === SHEET.transactions)!.data;
    const hdr = tx[0] as string[];
    expect(hdr).not.toContain('ID');
    const salary = tx.find(r => r[hdr.indexOf('Description')] === 'Salary, Dec')!;
    salary[hdr.indexOf('Amount')] = 26000;
    const res = await importWorkbook(src, parseWorkbook(sheets));
    expect(res).toMatchObject({ added: 1, updated: 0, failed: [] });
  });

  it('still applies edits from older exports that had an ID column', async () => {
    const t = (await src.txns.list()).find(x => x.description === 'Salary, Dec')!;
    const sheets = await exportFile(src);
    const tx = sheets.find(s => s.sheet === SHEET.transactions)!.data;
    const hdr = tx[0] as string[];
    for (const row of tx) row.unshift(row === tx[0] ? 'ID' : null);
    const salary = tx.find(r => r[hdr.indexOf('Description')] === 'Salary, Dec')!;
    salary[0] = t.id;
    salary[hdr.indexOf('Amount')] = 26000;
    const res = await importWorkbook(src, parseWorkbook(sheets));
    expect(res).toMatchObject({ updated: 1, failed: [] });
    expect((await src.txns.get(t.id))!.amount).toBe(26_000_00);
  });

  it('writes a CSV with quoting', async () => {
    const [tx] = await buildSheets(src);
    const csv = toCsv(tx);
    expect(csv.split('\r\n')[0]).toMatch(/^Date,Type,Description/);
    expect(csv).toContain('"Shoes ""sale"""');
    expect(csv).toContain('"Salary, Dec"');
  });

  it('respects date range and owner scope', async () => {
    const [tx] = await buildSheets(src, { from: '2026-12-04', to: '2026-12-06' });
    expect(tx.rows.map(r => r[1].value)).toEqual(['Expense', 'Refund']);
    const [biz] = await buildSheets(src, { ownerId: OWNER.business });
    expect(biz.rows.map(r => r[1].value)).toEqual(['Income', 'Owner move']);
  });
});

describe('legacy workbook (original spreadsheet layout)', () => {
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const legacy = (): RawSheet[] => [
    {
      sheet: 'Expense Entry', data: [
        ['EXPENSE ENTRY', null], ['How to use', null], ['Entries: 3', null],
        ['Date', 'Description', 'Category', 'Payment Method', 'Amount (₹)', 'Account', 'Notes', 'Row Check', 'Rank Key'],
        [d('2026-12-01'), 'Term Insurance', 'Insurance', 'UPI', 696, 'IOB', null, 'Ok', 696.0000005],
        [d('2026-12-04'), 'Fuel', 'Bike', 'UPI', 443, 'IOB', null, null, 443.1],
        [d('2026-12-04'), 'Fuel', 'Bike', 'UPI', 443, 'IOB', null, null, 443.2], // genuine duplicate in file
        [d('2026-12-05'), 'Dog food', 'Pets', 'GPay', 250, 'Wallet', 'new cat/method/account', null, null],
        ['bad', 'Broken', 'Misc', 'UPI', 10, 'IOB', null, null, null],
        [d('2026-12-06'), 'Zero', 'Misc', 'UPI', 0, 'IOB', null, null, null],
        [null, null, null, null, null, null, null, 'Ok', null],
        [d('2027-01-01'), 'After blank row', 'Misc', 'UPI', 5, 'IOB', null, null, null],
      ] as Cell[][],
    },
    {
      sheet: 'Income Tracker', data: [
        ['INCOME', null], ['x', null], ['y', null],
        ['Date', 'Income Source', 'Description', 'Amount', 'Account', 'Notes', null, 'INCOME SUMMARY'],
        [d('2026-12-01'), 'Salary', 'Nov salary', 18460, 'HDFC', null, null, 'Total income'],
        [null, null, null, null, null, null, null, 'Income in Dec'],
      ] as Cell[][],
    },
    {
      sheet: 'Lists & Settings', data: [
        ['LISTS'], [null], [null],
        [null, 'Category', 'Type', 'Spend #', null, 'Payment Method', null, 'Account', null, 'Income Source'],
        [null, 'Rent', 'Essential', 1, null, 'UPI', null, 'HDFC', null, 'Salary'],
        [null, 'Pets', 'Non-Essential', 2, null, 'GPay', null, 'IOB', null, 'Freelance'],
        [null, null, null, null, null, null, null, 'Wallet', null, null],
      ] as Cell[][],
    },
    {
      sheet: 'Budget Planner', data: [
        ['BUDGET'], ['x'], [null], [null],
        ['Category', 'Monthly Budget', 'Actual Spending'],
        ['Rent', 7500, 7500], ['Pets', 0, 0], ['Bike', 500, 443],
        ['TOTAL (excl. Investment)', 8000, 7943],
      ] as Cell[][],
    },
  ];

  it('parses rows, lists and budgets and reports bad rows', () => {
    const wb = parseWorkbook(legacy());
    if (wb.kind !== 'legacy') throw new Error('expected legacy');
    expect(wb.expenses).toHaveLength(4);
    expect(wb.expenses[0]).toMatchObject({ date: '2026-12-01', amount: 696_00, account: 'IOB', category: 'Insurance' });
    expect(wb.income).toEqual([{ date: '2026-12-01', source: 'Salary', description: 'Nov salary', amount: 18_460_00, account: 'HDFC', notes: '' }]);
    expect(wb.categories).toEqual([{ name: 'Rent', type: 'Essential' }, { name: 'Pets', type: 'Non-Essential' }]);
    expect(wb.accounts).toEqual(['HDFC', 'IOB', 'Wallet']);
    expect(wb.budgets).toEqual([{ category: 'Rent', monthly: 7_500_00 }, { category: 'Bike', monthly: 500_00 }]);
    expect(wb.issues.join('\n')).toMatch(/row 9: invalid date[\s\S]*row 10: invalid amount/);
  });

  it('imports into the ledger and is idempotent', async () => {
    const repo = await fresh();
    const res = await importWorkbook(repo, parseWorkbook(legacy()));
    expect(res).toMatchObject({ added: 5, skipped: 0, failed: [], budgets: 2 });
    expect(res.created.accounts).toEqual(['Wallet']);
    expect(res.created.categories).toEqual(['Pets']);
    expect(res.created.lists).toEqual(expect.arrayContaining(['GPay', 'Freelance']));

    const accts = await repo.accounts.list();
    const iob = accts.find(a => a.name === 'IOB Savings')!;
    const hdfc = accts.find(a => a.name === 'HDFC Savings')!;
    expect((await repo.accounts.balance(iob.id)).balance).toBe(-(696_00 + 443_00 * 2));
    expect((await repo.accounts.balance(hdfc.id)).balance).toBe(18_460_00);
    expect(await repo.reports.summary({ ownerId: OWNER.me })).toMatchObject({ income: 18_460_00, expense: 696_00 + 886_00 + 250_00 });

    const again = await importWorkbook(repo, parseWorkbook(legacy()));
    expect(again).toMatchObject({ added: 0, skipped: 5, budgets: 0 });
  });

  it('rejects unknown workbooks', () => {
    expect(() => parseWorkbook([{ sheet: 'Sheet1', data: [['a']] }])).toThrow('Not a recognised workbook');
  });
});

describe('date cells', () => {
  it('accepts Date, Excel serial and common text formats', () => {
    expect(toISODate(new Date('2026-12-04T00:00:00Z'))).toBe('2026-12-04');
    expect(toISODate(46360)).toBe('2026-12-04');
    expect(toISODate('04/12/2026')).toBe('2026-12-04');
    expect(toISODate('2026-12-04')).toBe('2026-12-04');
    expect(toISODate('4 Dec 2026')).toBe('2026-12-04');
    expect(toISODate('nope')).toBeNull();
  });
});

export type { Account };

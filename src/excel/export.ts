/**
 * Build the export workbook. `buildSheets` returns plain rows (testable);
 * `exportXlsx` turns them into an .xlsx Blob.
 */
import type { Repo } from '../db/repo';
import type { Account, Owner, Txn } from '../db/types';
import { fromPaise } from '../lib/money';
import { ACCOUNT_TYPE_LABEL, TXN_LABEL, OWNER_KIND_LABEL } from '../lib/format';
import { ACCOUNT_COLS, CATEGORY_COLS, DATE_FORMAT, LIST_COLS, MONEY_FORMAT, OWNER_COLS, SHEET, TXN_COLS, refundLabel } from './layout';

export type Value = string | number | boolean | Date | null;
export interface ExportCell { value: Value; kind?: 'money' | 'date' | 'pct' }
export interface ExportSheet { name: string; header: string[]; rows: ExportCell[][]; widths: number[] }

export interface ExportOptions {
  from?: string;
  to?: string;
  ownerId?: string;
}

const money = (p: number): ExportCell => ({ value: fromPaise(p), kind: 'money' });
const date = (d: string): ExportCell => {
  const [y, m, dd] = d.split('-').map(Number);
  return { value: new Date(Date.UTC(y, m - 1, dd)), kind: 'date' };
};
const text = (s: string | undefined | null): ExportCell => ({ value: s ?? '' });
const num = (n: number): ExportCell => ({ value: n });

export async function buildSheets(repo: Repo, opts: ExportOptions = {}): Promise<ExportSheet[]> {
  const [accounts, owners, categories, pms, sources, budgets] = await Promise.all([
    repo.accounts.list(true), repo.owners.list(true), repo.categories.list({ includeArchived: true }),
    repo.lists.list('paymentMethod'), repo.lists.list('incomeSource'), repo.budgets.list(),
  ]);
  const acc = new Map(accounts.map(a => [a.id, a]));
  const own = new Map(owners.map(o => [o.id, o]));
  const aName = (id?: string) => (id ? acc.get(id)?.name ?? '' : '');
  const oName = (id?: string) => (id ? own.get(id)?.name ?? '' : '');

  const all = await repo.txns.list({ from: opts.from, to: opts.to, ownerId: opts.ownerId });
  const txns = [...all].reverse(); // oldest first reads naturally in a spreadsheet
  const balances = await repo.reports.balances(opts.to);
  const sheets: ExportSheet[] = [];

  // ---- Transactions (restorable)
  sheets.push({
    name: SHEET.transactions, header: [...TXN_COLS],
    widths: [12, 14, 28, 18, 14, 12, 18, 18, 16, 16, 14, 14, 24, 30, 6],
    rows: txns.map(t => txnRow(t, aName, oName, id => all.find(x => x.id === id))),
  });

  // ---- Expenses / Income (friendly)
  const expenses = txns.filter((t): t is Extract<Txn, { type: 'expense' }> => t.type === 'expense');
  sheets.push({
    name: SHEET.expenses,
    header: ['Date', 'Description', 'Category', 'Payment Method', 'Amount', 'Account', 'Owner', 'Notes'],
    widths: [12, 28, 20, 14, 12, 18, 16, 24],
    rows: expenses.map(t => [date(t.date), text(t.description), text(t.category), text(t.paymentMethod), money(t.amount), text(aName(t.accountId)), text(oName(t.ownerId)), text(t.notes)]),
  });
  const income = txns.filter((t): t is Extract<Txn, { type: 'income' }> => t.type === 'income');
  sheets.push({
    name: SHEET.income,
    header: ['Date', 'Source', 'Description', 'Amount', 'Account', 'Owner', 'Payment Method', 'Notes'],
    widths: [12, 16, 28, 12, 18, 16, 14, 24],
    rows: income.map(t => [date(t.date), text(t.source), text(t.description), money(t.amount), text(aName(t.accountId)), text(oName(t.ownerId)), text(t.paymentMethod), text(t.notes)]),
  });

  // ---- Accounts with owner split
  const activeOwners = owners.filter(o => !o.archived || Object.values(balances.byAccount).some(b => b.byOwner[o.id]));
  sheets.push({
    name: SHEET.accounts, header: [...ACCOUNT_COLS, ...activeOwners.map(o => o.name)],
    widths: [20, 12, 14, 16, 16, 10, 14, 12, 12, 10, 20, ...activeOwners.map(() => 14)],
    rows: accounts.map(a => {
      const b = balances.byAccount[a.id];
      return [
        text(a.name), text(ACCOUNT_TYPE_LABEL[a.type]), text(a.institution), text(oName(a.holderOwnerId)),
        text(oName(a.defaultOwnerId)), text(a.status === 'archived' ? 'Archived' : 'Active'), money(b?.balance ?? 0),
        a.card ? money(a.card.limit) : text(''), a.card ? num(a.card.statementDay) : text(''),
        a.card ? num(a.card.dueDays) : text(''), text(a.description),
        ...activeOwners.map(o => money(b?.byOwner[o.id] ?? 0)),
      ];
    }),
  });

  // ---- Owner balances by account
  const shownAccounts = accounts.filter(a => a.status === 'active' || balances.byAccount[a.id]?.balance);
  sheets.push({
    name: SHEET.ownerBalances, header: ['Owner', 'Kind', 'Total', ...shownAccounts.map(a => a.name)],
    widths: [18, 12, 14, ...shownAccounts.map(() => 14)],
    rows: activeOwners.map(o => [
      text(o.name), text(OWNER_KIND_LABEL[o.kind]), money(balances.byOwner[o.id] ?? 0),
      ...shownAccounts.map(a => money(balances.byAccount[a.id]?.byOwner[o.id] ?? 0)),
    ]),
  });

  // ---- Category summary per owner (refunds reduce spending)
  const cat = new Map<string, { owner: string; category: string; total: number; count: number }>();
  for (const t of txns) {
    if (t.type !== 'expense' && t.type !== 'refund') continue;
    const key = `${t.ownerId}|${t.category}`;
    const row = cat.get(key) ?? { owner: oName(t.ownerId), category: t.category ?? '', total: 0, count: 0 };
    row.total += t.type === 'expense' ? t.amount : -t.amount;
    if (t.type === 'expense') row.count++;
    cat.set(key, row);
  }
  const catType = new Map(categories.map(c => [c.name, c.type]));
  sheets.push({
    name: SHEET.categorySummary, header: ['Owner', 'Category', 'Type', 'Total', 'Entries', 'Average'],
    widths: [18, 22, 14, 14, 10, 14],
    rows: [...cat.values()].sort((a, b) => a.owner.localeCompare(b.owner) || b.total - a.total)
      .map(r => [text(r.owner), text(r.category), text(catType.get(r.category) ?? ''), money(r.total), num(r.count), money(r.count ? Math.round(r.total / r.count) : 0)]),
  });

  // ---- Monthly per owner
  const monthlyRows: ExportCell[][] = [];
  for (const o of activeOwners) {
    if (opts.ownerId && o.id !== opts.ownerId) continue;
    for (const m of await repo.reports.monthly({ from: opts.from, to: opts.to, ownerId: o.id })) {
      monthlyRows.push([text(m.month), text(o.name), money(m.income), money(m.expense), money(m.net),
        m.income ? { value: m.net / m.income, kind: 'pct' } : text('')]);
    }
  }
  sheets.push({
    name: SHEET.monthly, header: ['Month', 'Owner', 'Income', 'Expense', 'Net', 'Savings Rate'],
    widths: [10, 18, 14, 14, 14, 12], rows: monthlyRows.sort((a, b) => String(a[0].value).localeCompare(String(b[0].value))),
  });

  // ---- Budget vs actual for the last month in range
  const month = (opts.to ?? new Date().toISOString().slice(0, 10)).slice(0, 7);
  const budgetRows: ExportCell[][] = [];
  for (const b of budgets) {
    if (opts.ownerId && b.ownerId !== opts.ownerId) continue;
    const s = await repo.reports.summary({ from: `${month}-01`, to: `${month}-31`, ownerId: b.ownerId });
    const spent = s.byCategory[b.category] ?? 0;
    const pct = b.monthly ? spent / b.monthly : 0;
    budgetRows.push([text(oName(b.ownerId)), text(b.category), money(b.monthly), money(spent), money(b.monthly - spent),
      { value: pct, kind: 'pct' }, text(pct > 1 ? 'Over budget' : pct >= 0.8 ? 'Near limit' : 'Within budget')]);
  }
  sheets.push({
    name: SHEET.budget, header: ['Owner', 'Category', `Budget (${month})`, 'Spent', 'Remaining', 'Used', 'Status'],
    widths: [18, 22, 14, 14, 14, 10, 14], rows: budgetRows,
  });

  // ---- Reference lists (make the file restorable)
  sheets.push({ name: SHEET.owners, header: [...OWNER_COLS], widths: [20, 12], rows: owners.map(o => [text(o.name), text(o.kind)]) });
  sheets.push({
    name: SHEET.categories, header: [...CATEGORY_COLS], widths: [24, 14, 10],
    rows: categories.map(c => [text(c.name), text(c.type), text(c.scope)]),
  });
  sheets.push({
    name: SHEET.lists, header: [...LIST_COLS], widths: [18, 20],
    rows: [...pms.map(p => [text('Payment method'), text(p.name)]), ...sources.map(s => [text('Income source'), text(s.name)])],
  });
  return sheets;
}

function txnRow(t: Txn, aName: (id?: string) => string, oName: (id?: string) => string, byId: (id: string) => Txn | undefined): ExportCell[] {
  let account = t.accountId, toAccount: string | undefined, owner = t.ownerId, toOwner: string | undefined;
  if (t.type === 'transfer') { account = t.fromAccountId; toAccount = t.toAccountId; }
  if (t.type === 'reallocation') { owner = t.fromOwnerId; toOwner = t.toOwnerId; }
  return [
    date(t.date), text(TXN_LABEL[t.type]), text(t.description), text(t.category),
    text(t.type === 'income' ? t.source : ''), money(t.amount), text(aName(account)), text(aName(toAccount)),
    text(oName(owner)), text(oName(toOwner)), text(t.paymentMethod), text(t.reference), text(t.notes),
    text(t.type === 'refund' ? refundOfLabel(byId(t.refundOf)) : ''), text(t.type === 'reallocation' ? (t.isLoan ? 'Yes' : 'No') : ''),
  ];
}

const refundOfLabel = (o?: Txn) => (o && o.type === 'expense' ? refundLabel(o) : '');

/** Render sheets to an .xlsx file (library loaded only when exporting). */
export async function toXlsx(sheets: ExportSheet[]): Promise<Blob> {
  const { default: writeXlsxFile } = await import('write-excel-file/universal');
  const header = (h: string) => ({ value: h, fontWeight: 'bold' as const, backgroundColor: '#E8EEF9', bottomBorderStyle: 'thin' as const });
  const cell = (c: ExportCell) => {
    if (c.value === null || c.value === '') return null;
    if (c.kind === 'money') return { value: c.value as number, type: Number, format: MONEY_FORMAT };
    if (c.kind === 'date') return { value: c.value as Date, type: Date, format: DATE_FORMAT };
    if (c.kind === 'pct') return { value: c.value as number, type: Number, format: '0%' };
    return c.value as string | number;
  };
  const book = sheets.map(s => ({
    sheet: s.name,
    data: [s.header.map(header), ...s.rows.map(r => r.map(cell))],
    columns: s.widths.map(width => ({ width })),
    stickyRowsCount: 1,
  }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return writeXlsxFile(book as any).toBlob();
}

/** CSV of the Transactions sheet (opens in any app). */
export function toCsv(sheet: ExportSheet): string {
  const fmt = (c: ExportCell) => {
    const v = c.value;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    const s = v === null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [sheet.header.join(','), ...sheet.rows.map(r => r.map(fmt).join(','))].join('\r\n');
}

export type { Account, Owner };

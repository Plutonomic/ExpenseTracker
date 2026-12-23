/**
 * Turn raw sheet cells into import-ready records. Pure: no database access.
 * Handles two formats:
 *  - "app":    a workbook exported by this app (has a Transactions sheet)
 *  - "legacy": the original "Expense tracker.xlsx" spreadsheet
 */
import { toPaise } from '../lib/money';
import type { AccountType, CategoryScope, CategoryType, ISODate, OwnerKind, TxnType } from '../db/types';
import { ACCOUNT_COLS, CATEGORY_COLS, LEGACY, LEGACY_ID_COL, LIST_COLS, OWNER_COLS, SHEET, TXN_COLS } from './layout';

export type Cell = string | number | boolean | Date | null;
export interface RawSheet { sheet: string; data: Cell[][] }

export interface LegacyExpense { date: ISODate; description: string; category: string; paymentMethod: string; amount: number; account: string; notes: string }
export interface LegacyIncome { date: ISODate; source: string; description: string; amount: number; account: string; notes: string }

export interface LegacyWorkbook {
  kind: 'legacy';
  expenses: LegacyExpense[];
  income: LegacyIncome[];
  categories: { name: string; type: CategoryType }[];
  paymentMethods: string[];
  accounts: string[];
  incomeSources: string[];
  budgets: { category: string; monthly: number }[];
  issues: string[];
}

export interface AppTxnRow {
  id: string; date: ISODate; type: TxnType; description: string; category: string; source: string;
  amount: number; account: string; toAccount: string; owner: string; toOwner: string;
  paymentMethod: string; reference: string; notes: string; refundOf: string; loan: boolean; row: number;
}

export interface AppWorkbook {
  kind: 'app';
  txns: AppTxnRow[];
  accounts: { name: string; type: AccountType; institution: string; holder: string; defaultOwner: string; status: 'active' | 'archived'; cardLimit: number; statementDay: number; dueDays: number; description: string }[];
  owners: { name: string; kind: OwnerKind }[];
  categories: { name: string; type: CategoryType; scope: CategoryScope }[];
  lists: { list: 'paymentMethod' | 'incomeSource'; name: string }[];
  issues: string[];
}

export type ParsedWorkbook = LegacyWorkbook | AppWorkbook;

// ------------------------------------------------------------ cell helpers

const pad = (n: number) => String(n).padStart(2, '0');

/** Excel cells → ISO date. Date objects are read as UTC midnight. */
export function toISODate(v: Cell): ISODate | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) { // Excel serial date
    return toISODate(new Date(Math.round((v - 25569) * 86400000)));
  }
  if (typeof v === 'string') {
    const s = v.trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s); // dd/mm/yyyy (India)
    if (m) return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
    const d = new Date(`${s} UTC`); // e.g. "04-Dec-2026", "4 Dec 2026"
    if (!Number.isNaN(d.getTime())) return toISODate(d);
  }
  return null;
}

const str = (v: Cell): string => (v === null || v === undefined ? '' : v instanceof Date ? toISODate(v) ?? '' : String(v).trim());
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Find the header row (first row containing all `required` titles) and map titles → column index. */
function findHeader(data: Cell[][], required: string[]): { row: number; col: (title: string) => number } | null {
  for (let r = 0; r < Math.min(data.length, 15); r++) {
    const titles = data[r].map(c => norm(str(c)));
    if (required.every(t => titles.some(x => x === norm(t) || x.startsWith(norm(t))))) {
      return {
        row: r,
        col: t => {
          const exact = titles.indexOf(norm(t));
          return exact >= 0 ? exact : titles.findIndex(x => x.startsWith(norm(t)));
        },
      };
    }
  }
  return null;
}

/** Rows after the header until the first fully blank row (in the given columns). */
function dataRows(data: Cell[][], headerRow: number, cols: number[]): { cells: Cell[]; row: number }[] {
  const out: { cells: Cell[]; row: number }[] = [];
  for (let r = headerRow + 1; r < data.length; r++) {
    const cells = data[r];
    if (cols.every(c => c < 0 || str(cells[c] ?? null) === '')) break;
    out.push({ cells, row: r + 1 });
  }
  return out;
}

const sheetByName = (sheets: RawSheet[], name: string) =>
  sheets.find(s => norm(s.sheet) === norm(name))?.data;

// ------------------------------------------------------------ entry point

export function parseWorkbook(sheets: RawSheet[]): ParsedWorkbook {
  const txns = sheetByName(sheets, SHEET.transactions);
  if (txns && findHeader(txns, ['Date', 'Type', 'Amount'])) return parseApp(sheets);
  if (sheetByName(sheets, LEGACY.expenses)) return parseLegacy(sheets);
  throw new Error(`Not a recognised workbook. Expected a "${SHEET.transactions}" sheet (exported by this app) or an "${LEGACY.expenses}" sheet.`);
}

// ------------------------------------------------------------ legacy

const CAT_TYPES: CategoryType[] = ['Essential', 'Non-Essential', 'Investment'];

function parseLegacy(sheets: RawSheet[]): LegacyWorkbook {
  const issues: string[] = [];
  const out: LegacyWorkbook = {
    kind: 'legacy', expenses: [], income: [], categories: [], paymentMethods: [], accounts: [], incomeSources: [], budgets: [], issues,
  };

  const money = (v: Cell, where: string): number | null => {
    const p = typeof v === 'number' ? Math.round(v * 100) : toPaise(str(v));
    if (!(p > 0)) { issues.push(`${where}: invalid amount "${str(v)}" (skipped)`); return null; }
    return p;
  };

  // Expenses
  const ex = sheetByName(sheets, LEGACY.expenses)!;
  const eh = findHeader(ex, ['Date', 'Description', 'Category', 'Amount']);
  if (!eh) issues.push(`"${LEGACY.expenses}": header row not found`);
  else {
    const c = { date: eh.col('Date'), desc: eh.col('Description'), cat: eh.col('Category'), pm: eh.col('Payment Method'), amt: eh.col('Amount'), acc: eh.col('Account'), notes: eh.col('Notes') };
    for (const { cells, row } of dataRows(ex, eh.row, [c.date, c.amt, c.desc])) {
      const where = `${LEGACY.expenses} row ${row}`;
      const date = toISODate(cells[c.date]);
      if (!date) { issues.push(`${where}: invalid date "${str(cells[c.date])}" (skipped)`); continue; }
      const amount = money(cells[c.amt], where);
      if (amount === null) continue;
      out.expenses.push({
        date, amount, description: str(cells[c.desc]), category: str(cells[c.cat]) || 'Miscellaneous',
        paymentMethod: c.pm >= 0 ? str(cells[c.pm]) : '', account: c.acc >= 0 ? str(cells[c.acc]) : '',
        notes: c.notes >= 0 ? str(cells[c.notes]) : '',
      });
    }
  }

  // Income
  const inc = sheetByName(sheets, LEGACY.income);
  const ih = inc && findHeader(inc, ['Date', 'Income Source', 'Amount']);
  if (inc && ih) {
    const c = { date: ih.col('Date'), src: ih.col('Income Source'), desc: ih.col('Description'), amt: ih.col('Amount'), acc: ih.col('Account'), notes: ih.col('Notes') };
    for (const { cells, row } of dataRows(inc, ih.row, [c.date, c.amt])) {
      const where = `${LEGACY.income} row ${row}`;
      const date = toISODate(cells[c.date]);
      if (!date) { issues.push(`${where}: invalid date (skipped)`); continue; }
      const amount = money(cells[c.amt], where);
      if (amount === null) continue;
      out.income.push({
        date, amount, source: str(cells[c.src]) || 'Other Income', description: str(cells[c.desc]),
        account: c.acc >= 0 ? str(cells[c.acc]) : '', notes: c.notes >= 0 ? str(cells[c.notes]) : '',
      });
    }
  }

  // Lists
  const ls = sheetByName(sheets, LEGACY.lists);
  const lh = ls && findHeader(ls, ['Category', 'Type', 'Payment Method']);
  if (ls && lh) {
    const col = (t: string) => lh.col(t);
    const read = (c: number) => {
      const vals: string[] = [];
      for (let r = lh.row + 1; r < ls.length; r++) {
        const v = str(ls[r]?.[c] ?? null);
        if (!v) break;
        vals.push(v);
      }
      return vals;
    };
    const names = read(col('Category'));
    const types = names.map((_, i) => str(ls[lh.row + 1 + i]?.[col('Type')] ?? null));
    out.categories = names.map((name, i) => ({
      name, type: (CAT_TYPES.find(t => norm(t) === norm(types[i])) ?? 'Non-Essential'),
    }));
    out.paymentMethods = read(col('Payment Method'));
    out.accounts = col('Account') >= 0 ? read(col('Account')) : [];
    out.incomeSources = col('Income Source') >= 0 ? read(col('Income Source')) : [];
  }

  // Budgets
  const bp = sheetByName(sheets, LEGACY.budget);
  const bh = bp && findHeader(bp, ['Category', 'Monthly Budget']);
  if (bp && bh) {
    const cc = bh.col('Category'), bc = bh.col('Monthly Budget');
    for (const { cells } of dataRows(bp, bh.row, [cc])) {
      const category = str(cells[cc]);
      if (/^total/i.test(category)) break;
      const v = cells[bc];
      const monthly = typeof v === 'number' ? Math.round(v * 100) : toPaise(str(v) || '0');
      if (category && monthly > 0) out.budgets.push({ category, monthly });
    }
  }
  return out;
}

// ------------------------------------------------------------ app export

const TYPES: TxnType[] = ['income', 'expense', 'transfer', 'refund', 'reallocation', 'adjustment', 'opening'];
const TYPE_BY_LABEL: Record<string, TxnType> = {
  income: 'income', expense: 'expense', transfer: 'transfer', refund: 'refund',
  'owner move': 'reallocation', reallocation: 'reallocation', adjustment: 'adjustment',
  'opening balance': 'opening', opening: 'opening',
};
const ACCOUNT_TYPES: Record<string, AccountType> = {
  savings: 'savings', current: 'current', cash: 'cash', 'credit card': 'credit_card', credit_card: 'credit_card', wallet: 'wallet', other: 'other',
};
const OWNER_KINDS: OwnerKind[] = ['personal', 'family', 'business', 'shared', 'other'];

function table<const C extends readonly string[]>(data: Cell[][] | undefined, cols: C) {
  if (!data) return [];
  const h = findHeader(data, [cols[0]]);
  if (!h) return [];
  const idx = cols.map(c => h.col(c));
  return dataRows(data, h.row, idx).map(({ cells, row }) => {
    const rec = { _row: row } as Record<C[number], Cell> & { _row: number };
    cols.forEach((c, i) => { (rec as Record<string, Cell>)[c] = idx[i] >= 0 ? cells[idx[i]] ?? null : null; });
    return rec;
  });
}

function parseApp(sheets: RawSheet[]): AppWorkbook {
  const issues: string[] = [];
  const out: AppWorkbook = { kind: 'app', txns: [], accounts: [], owners: [], categories: [], lists: [], issues };

  for (const r of table(sheetByName(sheets, SHEET.owners), OWNER_COLS)) {
    const kind = norm(str(r.Kind)) as OwnerKind;
    if (str(r.Name)) out.owners.push({ name: str(r.Name), kind: OWNER_KINDS.includes(kind) ? kind : 'other' });
  }
  for (const r of table(sheetByName(sheets, SHEET.accounts), ACCOUNT_COLS)) {
    if (!str(r.Name)) continue;
    out.accounts.push({
      name: str(r.Name), type: ACCOUNT_TYPES[norm(str(r.Type))] ?? 'other', institution: str(r.Institution),
      holder: str(r.Holder), defaultOwner: str(r['Default Owner']),
      status: norm(str(r.Status)) === 'archived' ? 'archived' : 'active',
      cardLimit: typeof r['Card Limit'] === 'number' ? Math.round(r['Card Limit'] * 100) : 0,
      statementDay: Number(r['Statement Day']) || 1, dueDays: Number(r['Due Days']) || 20,
      description: str(r.Description),
    });
  }
  for (const r of table(sheetByName(sheets, SHEET.categories), CATEGORY_COLS)) {
    if (!str(r.Name)) continue;
    out.categories.push({
      name: str(r.Name), type: CAT_TYPES.find(t => norm(t) === norm(str(r.Type))) ?? 'Non-Essential',
      scope: norm(str(r.Scope)) === 'business' ? 'business' : 'personal',
    });
  }
  for (const r of table(sheetByName(sheets, SHEET.lists), LIST_COLS)) {
    const list = norm(str(r.List)).startsWith('income') ? 'incomeSource' : 'paymentMethod';
    if (str(r.Name)) out.lists.push({ list, name: str(r.Name) });
  }

  for (const r of table(sheetByName(sheets, SHEET.transactions), [...TXN_COLS, LEGACY_ID_COL] as const)) {
    const where = `${SHEET.transactions} row ${r._row}`;
    const type = TYPE_BY_LABEL[norm(str(r.Type))];
    const date = toISODate(r.Date);
    const amount = typeof r.Amount === 'number' ? Math.round(r.Amount * 100) : toPaise(str(r.Amount));
    if (!type || !TYPES.includes(type)) { issues.push(`${where}: unknown type "${str(r.Type)}" (skipped)`); continue; }
    if (!date) { issues.push(`${where}: invalid date (skipped)`); continue; }
    if (!Number.isFinite(amount) || amount === 0) { issues.push(`${where}: invalid amount (skipped)`); continue; }
    out.txns.push({
      id: str(r[LEGACY_ID_COL]), date, type, amount, row: r._row,
      description: str(r.Description), category: str(r.Category), source: str(r.Source),
      account: str(r.Account), toAccount: str(r['To Account']), owner: str(r.Owner), toOwner: str(r['To Owner']),
      paymentMethod: str(r['Payment Method']), reference: str(r.Reference), notes: str(r.Notes),
      refundOf: str(r['Refund Of']), loan: ['yes', 'true', '1'].includes(norm(str(r.Loan))),
    });
  }
  return out;
}

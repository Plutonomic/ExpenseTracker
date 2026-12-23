/**
 * Sheet and column names shared by export and import, so an exported
 * workbook can always be imported back (restore, or edits made in Excel).
 */
export const SHEET = {
  transactions: 'Transactions',
  expenses: 'Expenses',
  income: 'Income',
  accounts: 'Accounts',
  ownerBalances: 'Owner Balances',
  categorySummary: 'Category Summary',
  monthly: 'Monthly',
  budget: 'Budget',
  owners: 'Owners',
  categories: 'Categories',
  lists: 'Lists',
} as const;

/**
 * Transactions sheet: one row per transaction. This is the restorable data.
 * No ID column: re-import matches rows by date, type, amount, description and
 * account instead. "Refund Of" holds a readable label of the original purchase.
 */
export const TXN_COLS = [
  'Date', 'Type', 'Description', 'Category', 'Source', 'Amount', 'Account', 'To Account',
  'Owner', 'To Owner', 'Payment Method', 'Reference', 'Notes', 'Refund Of', 'Loan',
] as const;

/** Older exports had an ID column first; still read it when present. */
export const LEGACY_ID_COL = 'ID';

/** Readable label for an expense, used in the "Refund Of" column. */
export const refundLabel = (t: { date: string; description: string; category?: string; amount: number }) =>
  `${t.date} · ${(t.description || t.category || '').trim()} · ${(t.amount / 100).toFixed(2)}`;

export const ACCOUNT_COLS = [
  'Name', 'Type', 'Institution', 'Holder', 'Default Owner', 'Status', 'Balance',
  'Card Limit', 'Statement Day', 'Due Days', 'Description',
] as const;

export const OWNER_COLS = ['Name', 'Kind'] as const;
export const CATEGORY_COLS = ['Name', 'Type', 'Scope'] as const;
export const LIST_COLS = ['List', 'Name'] as const;

/** Workbook made by the original spreadsheet tracker. */
export const LEGACY = {
  expenses: 'Expense Entry',
  income: 'Income Tracker',
  lists: 'Lists & Settings',
  budget: 'Budget Planner',
} as const;

export const MONEY_FORMAT = '"₹"#,##0.00';
export const DATE_FORMAT = 'dd-mmm-yyyy';

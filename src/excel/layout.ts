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

/** Transactions sheet: one row per transaction. This is the restorable data. */
export const TXN_COLS = [
  'ID', 'Date', 'Type', 'Description', 'Category', 'Source', 'Amount', 'Account', 'To Account',
  'Owner', 'To Owner', 'Payment Method', 'Reference', 'Notes', 'Refund Of', 'Loan',
] as const;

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

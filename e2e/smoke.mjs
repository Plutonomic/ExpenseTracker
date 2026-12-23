// End-to-end smoke test of the built web app in a mobile-sized browser.
// Usage: npm run build && node e2e/smoke.mjs [screenshotDir]
// Needs a Chromium-based browser: set BROWSER_PATH or have Edge/Chrome installed.
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import writeXlsxFile from 'write-excel-file/node';

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const candidates = [
  process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].filter(Boolean);
const executablePath = candidates.find(p => existsSync(p));

const server = await preview({ preview: { port: 4173, strictPort: true } });
const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
let promptAnswer = '';
page.on('dialog', d => (d.type() === 'prompt' ? d.accept(promptAnswer) : d.accept()));
const errors = [];
page.on('pageerror', e => errors.push(e.message));

const BASE = 'http://localhost:4173';
let failures = 0;
const expectText = async (text, where = 'body') => {
  try {
    await page.locator(where).getByText(text, { exact: false }).first().waitFor({ timeout: 4000 });
    console.log(`  ✓ ${text}`);
  } catch {
    failures++;
    console.log(`  ✗ expected "${text}"`);
  }
};
const shot = async name => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
const field = label => page.locator('.field').filter({ has: page.locator('.field-label', { hasText: new RegExp(`^${label}$`) }) });

async function add({ kind, amount, account, to, owner, category, source, description }) {
  await page.goto(`${BASE}/`);
  await page.getByRole('link', { name: 'Add' }).click();
  await page.getByLabel('Amount').waitFor();
  if (kind) await page.getByRole('radio', { name: kind, exact: true }).click();
  await page.getByLabel('Amount').fill(String(amount));
  if (description) await field('Description').locator('input').fill(description);
  if (account) await field(kind === 'Transfer' || kind === 'Card bill' ? 'From account' : 'Account').locator('select').selectOption({ label: account });
  if (to) await field('To account').locator('select').selectOption({ label: to });
  if (owner) await field('Whose money').getByRole('radio', { name: owner }).click();
  if (category) await field('Category').getByRole('radio', { name: category }).click();
  if (source) await field('Source').getByRole('radio', { name: source }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await page.waitForURL(u => !u.pathname.startsWith('/add'));
}

try {
  console.log('Home loads');
  await page.goto(BASE);
  await expectText('Money Overview');
  await shot('01-home-empty');

  console.log('Entries');
  await add({ kind: 'Income', amount: 25000, description: 'Salary', account: 'HDFC Savings', source: 'Salary' });
  await add({ kind: 'Income', amount: 5000, description: 'Shop GPay', account: 'IOB Savings', owner: "Mother's Business", source: 'Business Sales' });
  await add({ kind: 'Transfer', amount: 5000, account: 'HDFC Savings', to: 'IOB Savings' });
  await add({ kind: 'Expense', amount: 1000, description: 'Groceries', account: 'HDFC Credit Card', category: 'Groceries' });
  await add({ kind: 'Card bill', amount: 1000 });

  console.log('Overview numbers');
  await page.goto(BASE);
  await expectText('₹29,000');   // net worth: HDFC 19,000 + IOB 10,000, card 0
  await expectText('₹24,000');   // Me
  await expectText('₹5,000');    // Mother's Business
  await expectText('₹25,000');   // my income this month (business income excluded)
  await shot('02-home');

  console.log('Account split');
  await page.getByRole('link', { name: /IOB Savings/ }).first().click();
  await expectText('₹10,000');
  await expectText("Mother's Business");
  await shot('03-iob');

  console.log('Card');
  await page.goto(`${BASE}/accounts`);
  await page.getByRole('link', { name: /HDFC Credit Card/ }).click();
  await expectText('Outstanding');
  await expectText('Card bill payment');
  await shot('04-card');

  console.log('Reconcile');
  await page.goto(`${BASE}/accounts`);
  await page.getByRole('link', { name: /HDFC Savings/ }).click();
  await page.getByRole('button', { name: 'Reconcile' }).click();
  await field('Actual balance').locator('input').fill('18800');
  await page.getByRole('button', { name: 'Compare' }).click();
  await expectText('Off by');
  await page.getByRole('button', { name: 'Adjust' }).click();
  await expectText('Adjustment added');
  await expectText('₹18,800');
  await shot('05-reconcile');

  console.log('Activity + filter');
  await page.goto(`${BASE}/txns`);
  await expectText('Shop GPay');
  await page.getByPlaceholder('Search').fill('groc');
  await expectText('Groceries');
  await shot('06-activity');

  console.log('Edit + delete');
  await page.getByRole('link', { name: /Groceries/ }).first().click();
  await expectText('Edit expense');
  await page.getByRole('button', { name: 'Delete' }).click();
  await expectText('Deleted');

  console.log('New account with split opening');
  await page.goto(`${BASE}/accounts/new`);
  await field('Account name').locator('input').fill('Joint Wallet');
  await page.getByRole('radio', { name: 'Wallet' }).click();
  await field('Opening balance').locator('input').first().fill('1200');
  await page.getByRole('button', { name: 'Add account' }).click();
  await expectText('₹1,200');
  await shot('07-new-account');

  console.log('Import a legacy spreadsheet');
  const tmp = mkdtempSync(join(tmpdir(), 'et-e2e-'));
  const legacyPath = join(tmp, 'legacy.xlsx');
  const d = s => new Date(`${s}T00:00:00Z`);
  const legacy = await writeXlsxFile([
    { sheet: 'Expense Entry', data: [['EXPENSE ENTRY'], ['help'], ['Entries: 2'],
      ['Date', 'Description', 'Category', 'Payment Method', 'Amount (₹)', 'Account', 'Notes'],
      [{ value: d('2026-11-03'), type: Date, format: 'dd-mmm-yyyy' }, 'Old fuel', 'Bike', 'UPI', 443, 'IOB', null],
      [{ value: d('2026-11-04'), type: Date, format: 'dd-mmm-yyyy' }, 'Old snacks', 'Outside Snacks', 'Cash', 30, 'Cash', 'x']] },
    { sheet: 'Income Tracker', data: [['INCOME'], ['x'], ['y'],
      ['Date', 'Income Source', 'Description', 'Amount', 'Account', 'Notes'],
      [{ value: d('2026-11-01'), type: Date, format: 'dd-mmm-yyyy' }, 'Salary', 'Oct salary', 18000, 'HDFC', null]] },
  ]).toArrayBuffer();
  writeFileSync(legacyPath, Buffer.from(legacy));
  await page.goto(`${BASE}/import`);
  await page.locator('input[type=file]').setInputFiles(legacyPath);
  await expectText('Original spreadsheet tracker');
  await expectText('2 expenses, 1 income');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expectText('3 added');
  await shot('08-import');

  console.log('Export backup and re-import it');
  await page.goto(`${BASE}/export`);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Export Excel/ }).click(),
  ]);
  const backupPath = join(tmp, download.suggestedFilename());
  await download.saveAs(backupPath);
  console.log(`  ✓ downloaded ${download.suggestedFilename()}`);
  await page.goto(`${BASE}/import`);
  await page.locator('input[type=file]').setInputFiles(backupPath);
  await expectText('Exported by this app');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expectText('0 added · 0 updated');

  console.log('Sheet view');
  await page.goto(`${BASE}/sheet`);
  await page.getByRole('radio', { name: 'All' }).click();
  await expectText('Old fuel', '.sheet');
  await expectText('Shop GPay', '.sheet');
  await page.getByRole('button', { name: /^Amount/ }).click();
  const tops = await page.locator('.sheet .tr:not(.thead)').evaluateAll(rs => rs.map(r => r.getBoundingClientRect().top));
  if (new Set(tops).size === tops.length && tops.length > 1) console.log(`  ✓ ${tops.length} sheet rows laid out separately`);
  else { failures++; console.log('  ✗ sheet rows overlap', tops); }
  await shot('09-sheet');

  console.log('Budgets and alerts');
  await page.goto(`${BASE}/budgets`);
  promptAnswer = 'Shopping';
  const addBudget = page.getByRole('button', { name: 'Add a budget for another category' });
  // first prompt asks the category, the second the amount
  page.once('dialog', () => { promptAnswer = '500'; });
  await addBudget.click();
  await expectText('Budget saved');
  await expectText('Within budget');
  promptAnswer = '';
  await add({ kind: 'Expense', amount: 600, description: 'Shirt', account: 'HDFC Savings', category: 'Shopping' });
  await expectText('Over budget: Shopping');
  await page.goto(`${BASE}/budgets`);
  await expectText('Over budget');
  await expectText('₹100 over');
  await shot('10-budgets');
  // tapping a budget opens its entries for that month
  await page.locator('.card.tappable', { hasText: 'Shopping' }).first().click();
  await page.waitForURL(u => u.pathname === '/txns' && u.searchParams.get('category') === 'Shopping');
  await expectText('Shirt');
  await expectText('Shopping ·', '.top');
  await page.goto(BASE);
  await expectText('1 over budget');

  console.log('Insights');
  await page.goto(`${BASE}/insights`);
  await expectText('Last 12 months');
  await expectText('Savings rate');
  await expectText('Shopping', '.rank');
  const bars = await page.locator('.chart svg path').count();
  if (bars > 0) console.log(`  ✓ ${bars} bars drawn`); else { failures++; console.log('  ✗ no bars drawn'); }
  await shot('11-insights');

  console.log('Business');
  await page.goto(`${BASE}/business`);
  await expectText("Today's takings");
  await expectText('Cash in hand');
  await page.getByRole('link', { name: '+ Cash sale' }).click();
  await page.getByLabel('Amount').fill('750');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForURL(u => u.pathname === '/business');
  await expectText('₹5,750'); // Shop GPay 5,000 earlier today + 750 cash
  await shot('12-business');

  console.log('Description suggestions');
  await page.goto(`${BASE}/add`);
  await field('Description').locator('input').fill('Sh');
  await shot('17-suggestions');
  await page.locator('.suggest-list li', { hasText: 'Shirt' }).first().click();
  const descVal = await field('Description').locator('input').inputValue();
  if (descVal === 'Shirt' && !(await page.locator('.suggest-list').count())) console.log('  ✓ suggestion picked and list closed');
  else { failures++; console.log('  ✗ suggestion list: value=' + descVal); }

  console.log('Themes');
  await page.goto(`${BASE}/settings`);
  await page.getByRole('radio', { name: 'Light', exact: true }).click();
  await page.getByRole('radio', { name: 'Green' }).click();
  const theme = await page.evaluate(() => [document.documentElement.dataset.mode, document.documentElement.dataset.accent].join('/'));
  if (theme === 'light/green') console.log('  ✓ theme applied'); else { failures++; console.log('  ✗ theme: ' + theme); }
  await page.reload();
  await shot('15-theme-light-green');
  const kept = await page.evaluate(() => document.documentElement.dataset.accent);
  if (kept === 'green') console.log('  ✓ theme kept after reload'); else { failures++; console.log('  ✗ theme not kept: ' + kept); }
  await page.getByRole('radio', { name: 'Black (OLED)' }).click();
  await page.getByRole('radio', { name: 'Purple' }).click();
  await page.goto(BASE);
  await shot('16-theme-black-purple');
  await page.goto(`${BASE}/settings`);
  await page.getByRole('radio', { name: 'Match phone' }).click();
  await page.getByRole('radio', { name: 'Blue' }).click();

  console.log('Recurring + receipt');
  const sd = new Date(); sd.setMonth(sd.getMonth() - 2);
  const start = `${sd.getFullYear()}-${String(sd.getMonth() + 1).padStart(2, "0")}-${String(sd.getDate()).padStart(2, "0")}`;
  await page.goto(`${BASE}/add`);
  await page.getByLabel('Amount').fill('649');
  await field('Description').locator('input').fill('Netflix');
  await field('Category').getByRole('radio').first().click();
  await field('Date').locator('input').fill(start);
  await field('Repeat').getByRole('radio', { name: 'Monthly' }).click();
  // 1x1 PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.locator('input[type=file]').setInputFiles({ name: 'r.png', mimeType: 'image/png', buffer: png });
  await page.locator('.receipt img').waitFor({ timeout: 4000 }).then(() => console.log('  ✓ receipt preview'), () => { failures++; console.log('  ✗ receipt preview'); });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForURL(u => !u.pathname.startsWith('/add'));
  await page.goto(`${BASE}/recurring`);
  await expectText('Netflix');
  await expectText('posted 3×'); // start, +1 month, +2 months (today)
  await shot('13-recurring');
  await page.goto(`${BASE}/txns`);
  await page.getByText('Netflix').last().click(); // oldest = the date typed, which holds the photo
  await page.locator('.receipt img').waitFor({ timeout: 4000 }).then(() => console.log('  ✓ receipt saved with entry'), () => { failures++; console.log('  ✗ receipt not saved'); });

  console.log('PIN lock');
  await page.goto(`${BASE}/settings`);
  promptAnswer = '1234';
  await page.getByRole('button', { name: 'Set up PIN lock' }).click();
  await expectText('Turn off lock');
  promptAnswer = '';
  await page.reload();
  await expectText('Enter PIN');
  await shot('14-lock');
  for (const k of ['9', '9', '9', '9', '9', '9']) await page.getByRole('button', { name: k, exact: true }).click();
  await expectText('Wrong PIN');
  for (const k of ['1', '2', '3', '4']) await page.getByRole('button', { name: k, exact: true }).click();
  await expectText('Security'); // unlocked, back on Settings
  await page.getByRole('button', { name: 'Turn off lock' }).click();
  await expectText('Set up PIN lock');
} finally {
  if (errors.length) { failures += errors.length; console.log('Page errors:', errors); }
  await browser.close();
  await new Promise(r => server.httpServer.close(r));
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);

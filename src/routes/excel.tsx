import { useState } from 'preact/hooks';
import { activeOwners, changed, toast, useRepo } from '../state';
import { monthEnd, monthStart, todayISO } from '../lib/format';
import { canShare, saveFile, shareFile, type SavedFile } from '../lib/files';
import { Card, Chips, Field, Header, Select, val } from '../ui/components';
import type { ParsedWorkbook } from '../excel/parse';
import type { ImportResult } from '../excel/import';

// ================================================================ export

type Scope = 'month' | 'lastMonth' | 'year' | 'all' | 'custom';

function rangeFor(scope: Scope, custom: { from: string; to: string }) {
  const t = todayISO();
  const prev = new Date(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 2, 1);
  const prevISO = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}-01`;
  switch (scope) {
    case 'month': return { from: monthStart(t), to: monthEnd(t), label: t.slice(0, 7) };
    case 'lastMonth': return { from: prevISO, to: monthEnd(prevISO), label: prevISO.slice(0, 7) };
    case 'year': return { from: `${t.slice(0, 4)}-01-01`, to: `${t.slice(0, 4)}-12-31`, label: t.slice(0, 4) };
    case 'all': return { from: undefined, to: undefined, label: 'all' };
    case 'custom': return { from: custom.from || undefined, to: custom.to || undefined, label: `${custom.from || 'start'}_to_${custom.to || 'now'}` };
  }
}

export function ExportPage() {
  const repo = useRepo();
  const [scope, setScope] = useState<Scope>('all');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [ownerId, setOwnerId] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ file: SavedFile; name: string } | null>(null);

  async function run(format: 'xlsx' | 'csv') {
    setBusy(true);
    setSaved(null);
    try {
      const { buildSheets, toXlsx, toCsv } = await import('../excel/export');
      const r = rangeFor(scope, custom);
      const sheets = await buildSheets(repo, { from: r.from, to: r.to, ownerId: ownerId || undefined });
      const name = `ExpenseTracker_${r.label}_${todayISO()}.${format}`;
      const blob = format === 'xlsx'
        ? await toXlsx(sheets)
        : new Blob(['\ufeff' + toCsv(sheets[0])], { type: 'text/csv' }); // BOM so Excel reads ₹
      const file = await saveFile(blob, name);
      setSaved({ file, name });
      if (scope === 'all' && !ownerId && format === 'xlsx') await repo.settings.set('lastBackupAt', Date.now());
      toast(`Saved to ${file.location}`);
      if (canShare()) await shareFile(file, name);
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="page">
      <Header title="Export to Excel" back />
      <Card class="form">
        <Field group label="Period">
          <Chips wrap value={scope} onChange={setScope} options={[
            { value: 'month', label: 'This month' }, { value: 'lastMonth', label: 'Last month' },
            { value: 'year', label: 'This year' }, { value: 'all', label: 'All time' }, { value: 'custom', label: 'Custom' },
          ]} />
        </Field>
        {scope === 'custom' && (
          <div class="grid2">
            <Field label="From"><input class="input" type="date" value={custom.from} onInput={e => setCustom({ ...custom, from: val(e) })} /></Field>
            <Field label="To"><input class="input" type="date" value={custom.to} onInput={e => setCustom({ ...custom, to: val(e) })} /></Field>
          </div>
        )}
        <Field label="Owner">
          <Select value={ownerId} onChange={setOwnerId} placeholder="Everyone"
            options={activeOwners().map(o => ({ value: o.id, label: o.name }))} />
        </Field>
        <button class="btn primary block" disabled={busy} onClick={() => run('xlsx')}>{busy ? 'Preparing…' : 'Export Excel (.xlsx)'}</button>
        <button class="btn block" disabled={busy} onClick={() => run('csv')}>Export CSV (transactions)</button>
      </Card>
      {saved && (
        <Card>
          <p class="small">Saved <b>{saved.name}</b> to {saved.file.location}.</p>
          {canShare() && <button class="btn block" onClick={() => shareFile(saved.file, saved.name)}>Share / open in Excel</button>}
        </Card>
      )}
      <p class="muted small pad">
        The workbook has Transactions, Expenses, Income, Accounts, Owner Balances, Category Summary,
        Monthly and Budget sheets. Use an <b>All time</b> export as a backup: importing it restores everything,
        and changes you make to rows in Excel are applied when you import it back.
      </p>
    </div>
  );
}

// ================================================================ import

export function ImportPage() {
  const repo = useRepo();
  const [parsed, setParsed] = useState<{ wb: ParsedWorkbook; name: string } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function pick(e: Event) {
    const input = e.currentTarget as HTMLInputElement; // currentTarget is null after an await
    const file = input.files?.[0];
    if (!file) return;
    setBusy(true);
    setResult(null);
    setParsed(null);
    try {
      const [{ default: readXlsxFile }, { parseWorkbook }] = await Promise.all([
        import('read-excel-file/universal'), import('../excel/parse'),
      ]);
      const sheets = await readXlsxFile(file);
      setParsed({ wb: parseWorkbook(sheets as never), name: file.name });
    } catch (err) {
      toast(`Couldn't read file: ${(err as Error).message}`);
    } finally {
      setBusy(false);
      input.value = ''; // allow picking the same file again
    }
  }

  async function apply() {
    if (!parsed) return;
    setBusy(true);
    try {
      const { importWorkbook } = await import('../excel/import');
      const r = await importWorkbook(repo, parsed.wb);
      setResult(r);
      setParsed(null);
      await changed();
      toast(`Imported: ${r.added} added, ${r.updated} updated`);
    } catch (err) {
      toast(`Import failed: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const wb = parsed?.wb;
  return (
    <div class="page">
      <Header title="Import from Excel" back />
      <Card class="form">
        <p class="small muted">
          Pick your original <b>Expense tracker.xlsx</b>, or a workbook exported by this app.
          Importing twice is safe: entries already in the app are skipped.
        </p>
        <label class="btn primary block">
          {busy ? 'Working…' : 'Choose .xlsx file'}
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={pick} disabled={busy} />
        </label>
      </Card>

      {wb && (
        <Card class="form">
          <b>{parsed!.name}</b>
          <span class="muted small">{wb.kind === 'legacy' ? 'Original spreadsheet tracker' : 'Exported by this app'}</span>
          {wb.kind === 'legacy' ? (
            <ul class="plain">
              <li>{wb.expenses.length} expenses, {wb.income.length} income entries</li>
              <li>{wb.categories.length} categories, {wb.budgets.length} budgets</li>
              <li>Accounts: {wb.accounts.join(', ') || '-'}</li>
              <li class="muted small">All entries are recorded as <b>your</b> money. Change the owner on any entry afterwards.</li>
            </ul>
          ) : (
            <ul class="plain">
              <li>{wb.txns.length} transactions</li>
              <li>{wb.accounts.length} accounts, {wb.owners.length} owners, {wb.categories.length} categories</li>
              <li class="muted small">Matched by ID: changed rows are updated. Rows deleted in Excel are not deleted here.</li>
            </ul>
          )}
          {wb.issues.length > 0 && (
            <details class="more"><summary>{wb.issues.length} row(s) will be skipped</summary>
              <ul class="plain small">{wb.issues.slice(0, 50).map(i => <li>{i}</li>)}</ul>
            </details>
          )}
          <button class="btn primary block" disabled={busy} onClick={apply}>Import</button>
        </Card>
      )}

      {result && (
        <Card class="form">
          <b>Import complete</b>
          <ul class="plain">
            <li>{result.added} added · {result.updated} updated · {result.skipped} already present</li>
            {result.budgets > 0 && <li>{result.budgets} budgets set</li>}
            {result.created.accounts.length > 0 && <li>New accounts: {result.created.accounts.join(', ')}</li>}
            {result.created.categories.length > 0 && <li>New categories: {result.created.categories.join(', ')}</li>}
            {result.created.owners.length > 0 && <li>New owners: {result.created.owners.join(', ')}</li>}
          </ul>
          {result.failed.length > 0 && (
            <details class="more" open><summary class="neg">{result.failed.length} failed</summary>
              <ul class="plain small">{result.failed.map(f => <li>{f.row}: {f.error}</li>)}</ul>
            </details>
          )}
          <p class="muted small">Tip: set each account's opening balance (Accounts → account → Reconcile) so balances match your bank.</p>
          <a class="btn block" href="/accounts">Go to accounts</a>
        </Card>
      )}
    </div>
  );
}

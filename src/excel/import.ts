/**
 * Apply a parsed workbook to the database. Safe to run repeatedly:
 *  - legacy rows already present (same type, date, amount, description, account) are skipped
 *  - app-export rows with an ID (older exports) are matched by ID: unchanged → skipped, changed → updated, new → added
 *  - app-export rows without an ID are matched like legacy rows (same content → skipped)
 * Rows deleted in Excel are NOT deleted in the app (never destroy data on import).
 */
import type { Repo } from '../db/repo';
import { OWNER, V1_ACCOUNT_MAP } from '../db/seed';
import type { Account, AccountType, Owner, Txn, TxnInput } from '../db/types';
import { accountsOf } from '../db/ledger';
import { refundLabel } from './layout';
import type { AppTxnRow, AppWorkbook, LegacyWorkbook, ParsedWorkbook } from './parse';

export interface ImportResult {
  added: number;
  updated: number;
  skipped: number;
  failed: { row: string; error: string }[];
  created: { accounts: string[]; owners: string[]; categories: string[]; lists: string[] };
  budgets: number;
}

const newResult = (): ImportResult => ({
  added: 0, updated: 0, skipped: 0, failed: [], budgets: 0,
  created: { accounts: [], owners: [], categories: [], lists: [] },
});

const norm = (s: string) => s.toLowerCase().trim();

export function importWorkbook(repo: Repo, wb: ParsedWorkbook): Promise<ImportResult> {
  return wb.kind === 'legacy' ? importLegacy(repo, wb) : importApp(repo, wb);
}

// ------------------------------------------------------------ shared lookups

async function lookups(repo: Repo, res: ImportResult) {
  let accounts = await repo.accounts.list(true);
  let owners = await repo.owners.list(true);
  const cats = new Set((await repo.categories.list({ includeArchived: true })).map(c => norm(c.name)));
  const lists = {
    paymentMethod: new Set((await repo.lists.list('paymentMethod', true)).map(i => norm(i.name))),
    incomeSource: new Set((await repo.lists.list('incomeSource', true)).map(i => norm(i.name))),
  };

  const findAccount = (name: string): Account | undefined => {
    const n = norm(name);
    const mapped = V1_ACCOUNT_MAP[name]?.name;
    return accounts.find(a => norm(a.name) === n)
      ?? (mapped ? accounts.find(a => a.name === mapped) : undefined)
      ?? accounts.find(a => norm(a.institution) === n && a.type !== 'credit_card');
  };

  return {
    findAccount,
    async account(name: string, spec?: Partial<Account>): Promise<Account> {
      const found = findAccount(name || 'Other');
      if (found) return found;
      const type: AccountType = spec?.type ?? (norm(name) === 'cash' ? 'cash' : 'other');
      const acc = await repo.accounts.add({
        name: name || 'Other', institution: spec?.institution ?? '', type,
        holderOwnerId: spec?.holderOwnerId ?? OWNER.me, defaultOwnerId: spec?.defaultOwnerId ?? OWNER.me,
        description: spec?.description ?? 'Created by import',
        ...(type === 'credit_card' ? { card: spec?.card ?? { limit: 0, statementDay: 1, dueDays: 20 } } : {}),
      });
      if (spec?.status === 'archived') await repo.accounts.archive(acc.id);
      accounts = await repo.accounts.list(true);
      res.created.accounts.push(acc.name);
      return acc;
    },
    async owner(name: string, kind: Owner['kind'] = 'other'): Promise<Owner> {
      const n = norm(name);
      const found = owners.find(o => norm(o.name) === n);
      if (found) return found;
      const o = await repo.owners.add(name, kind);
      owners = await repo.owners.list(true);
      res.created.owners.push(o.name);
      return o;
    },
    async category(name: string, type: Parameters<Repo['categories']['add']>[1] = 'Non-Essential', scope: 'personal' | 'business' = 'personal') {
      if (!name || cats.has(norm(name))) return;
      await repo.categories.add(name, type, scope);
      cats.add(norm(name));
      res.created.categories.push(name);
    },
    async listItem(kind: 'paymentMethod' | 'incomeSource', name: string) {
      if (!name || lists[kind].has(norm(name))) return;
      await repo.lists.add(kind, name);
      lists[kind].add(norm(name));
      res.created.lists.push(name);
    },
  };
}

const dedupeKey = (t: Pick<Txn, 'type' | 'date' | 'amount' | 'description'> & { accounts: string[] }) =>
  [t.type, t.date, t.amount, norm(t.description), t.accounts.join('>')].join('|');

// ------------------------------------------------------------ legacy workbook

async function importLegacy(repo: Repo, wb: LegacyWorkbook): Promise<ImportResult> {
  const res = newResult();
  const L = await lookups(repo, res);

  for (const c of wb.categories) await L.category(c.name, c.type);
  for (const p of wb.paymentMethods) await L.listItem('paymentMethod', p);
  for (const s of wb.incomeSources) await L.listItem('incomeSource', s);
  for (const a of wb.accounts) await L.account(a);

  // Multiset of what's already stored, so re-importing the same file adds nothing
  // while genuine same-day duplicates inside the file are kept.
  const existing = new Map<string, number>();
  for (const t of await repo.txns.list()) {
    const k = dedupeKey({ ...t, accounts: accountsOf(t) });
    existing.set(k, (existing.get(k) ?? 0) + 1);
  }
  const seenOrAdd = (k: string) => {
    const n = existing.get(k) ?? 0;
    if (n > 0) { existing.set(k, n - 1); return false; }
    return true;
  };

  for (const [i, e] of wb.expenses.entries()) {
    await L.category(e.category);
    await L.listItem('paymentMethod', e.paymentMethod);
    const acc = await L.account(e.account);
    const input: TxnInput = {
      type: 'expense', date: e.date, description: e.description, notes: e.notes, amount: e.amount,
      category: e.category, paymentMethod: e.paymentMethod || undefined, accountId: acc.id, ownerId: OWNER.me,
    };
    if (!seenOrAdd(dedupeKey({ ...input, accounts: [acc.id] }))) { res.skipped++; continue; }
    try { await repo.txns.add(input); res.added++; } catch (err) { res.failed.push({ row: `Expense ${i + 1}`, error: (err as Error).message }); }
  }

  for (const [i, inc] of wb.income.entries()) {
    await L.listItem('incomeSource', inc.source);
    const acc = await L.account(inc.account);
    const input: TxnInput = {
      type: 'income', date: inc.date, description: inc.description, notes: inc.notes, amount: inc.amount,
      source: inc.source, accountId: acc.id, ownerId: OWNER.me,
    };
    if (!seenOrAdd(dedupeKey({ ...input, accounts: [acc.id] }))) { res.skipped++; continue; }
    try { await repo.txns.add(input); res.added++; } catch (err) { res.failed.push({ row: `Income ${i + 1}`, error: (err as Error).message }); }
  }

  const haveBudgets = new Set((await repo.budgets.list(OWNER.me)).map(b => b.category));
  for (const b of wb.budgets) {
    if (haveBudgets.has(b.category)) continue; // never overwrite budgets set in the app
    await L.category(b.category);
    await repo.budgets.set(OWNER.me, b.category, b.monthly);
    res.budgets++;
  }
  return res;
}

// ------------------------------------------------------------ app workbook (restore / Excel edits)

async function importApp(repo: Repo, wb: AppWorkbook): Promise<ImportResult> {
  const res = newResult();
  const L = await lookups(repo, res);

  for (const o of wb.owners) await L.owner(o.name, o.kind);
  for (const c of wb.categories) await L.category(c.name, c.type, c.scope);
  for (const l of wb.lists) await L.listItem(l.list, l.name);
  for (const a of wb.accounts) {
    const spec = {
      type: a.type, institution: a.institution, description: a.description, status: a.status,
      holderOwnerId: (await L.owner(a.holder || 'Me', 'personal')).id,
      defaultOwnerId: (await L.owner(a.defaultOwner || 'Me', 'personal')).id,
      ...(a.type === 'credit_card' ? { card: { limit: a.cardLimit, statementDay: a.statementDay, dueDays: a.dueDays } } : {}),
    };
    const existing = L.findAccount(a.name);
    if (!existing) { await L.account(a.name, spec); continue; }
    // Restore: the file's settings win for an account that already exists
    // (e.g. the seeded credit card). Type changes are not applied: history depends on it.
    const patch = {
      institution: spec.institution, description: spec.description, status: spec.status,
      holderOwnerId: spec.holderOwnerId, defaultOwnerId: spec.defaultOwnerId,
      ...(existing.type === 'credit_card' && spec.card ? { card: spec.card } : {}),
    };
    const changed = (Object.keys(patch) as (keyof typeof patch)[])
      .some(k => JSON.stringify(existing[k]) !== JSON.stringify(patch[k]));
    if (changed) await repo.accounts.update(existing.id, patch);
  }

  // Content multiset of what is stored, for rows that carry no ID.
  const existing = new Map<string, number>();
  for (const t of await repo.txns.list()) {
    const k = dedupeKey({ ...t, accounts: accountsOf(t) });
    existing.set(k, (existing.get(k) ?? 0) + 1);
  }

  // Expenses before refunds, so refunds can link to them.
  const rows = [...wb.txns].sort((a, b) => Number(a.type === 'refund') - Number(b.type === 'refund'));
  for (const r of rows) {
    try {
      if (r.type === 'refund') r.refundOf = await resolveRefundOf(repo, r.refundOf);
      const input = await toInput(r, L);
      if (!r.id) {
        // A refund with no account goes back to the purchase's account; match on that.
        if (input.type === 'refund' && !input.accountId) {
          const orig = await repo.txns.get(input.refundOf);
          if (orig?.type === 'expense') input.accountId = orig.accountId;
        }
        const k = dedupeKey({ ...(input as unknown as Txn), accounts: accountsOf(input as unknown as Txn) });
        const n = existing.get(k) ?? 0;
        if (n > 0) { existing.set(k, n - 1); res.skipped++; continue; }
        await repo.txns.add(input);
        res.added++;
        continue;
      }
      const current = await repo.txns.get(r.id);
      if (!current) {
        await repo.txns.add(input, r.id ? { id: r.id } : {});
        res.added++;
      } else if (sameTxn(current, input)) {
        res.skipped++;
      } else {
        await repo.txns.update(current.id, input);
        res.updated++;
      }
    } catch (err) {
      res.failed.push({ row: `Transactions row ${r.row}`, error: (err as Error).message });
    }
  }
  return res;
}

/** "Refund Of" is an ID (older exports) or a readable label of the original expense. */
async function resolveRefundOf(repo: Repo, ref: string): Promise<string> {
  if (!ref) throw new Error('Refund Of is empty: which purchase was refunded?');
  if (await repo.txns.get(ref)) return ref;
  const want = norm(ref);
  const hit = (await repo.txns.list()).find(t => t.type === 'expense' && norm(refundLabel(t)) === want);
  if (!hit) throw new Error(`Refund Of: no purchase matching "${ref}"`);
  return hit.id;
}

type L = Awaited<ReturnType<typeof lookups>>;

async function toInput(r: AppTxnRow, L: L): Promise<TxnInput> {
  const common = {
    date: r.date, description: r.description, notes: r.notes,
    paymentMethod: r.paymentMethod || undefined, reference: r.reference || undefined,
  };
  const acc = async (name: string) => (await L.account(name)).id;
  const own = async (name: string) => (await L.owner(name || 'Me', 'personal')).id;
  const amount = Math.abs(r.amount);
  switch (r.type) {
    case 'income':
      await L.listItem('incomeSource', r.source);
      return { ...common, type: 'income', accountId: await acc(r.account), ownerId: await own(r.owner), amount, source: r.source || 'Other Income', category: r.category || undefined };
    case 'expense':
      await L.category(r.category);
      return { ...common, type: 'expense', accountId: await acc(r.account), ownerId: await own(r.owner), amount, category: r.category || 'Miscellaneous' };
    case 'transfer':
      return { ...common, type: 'transfer', fromAccountId: await acc(r.account), toAccountId: await acc(r.toAccount), ownerId: await own(r.owner), amount };
    case 'refund':
      return { ...common, type: 'refund', refundOf: r.refundOf, amount, accountId: r.account ? await acc(r.account) : undefined };
    case 'reallocation':
      return { ...common, type: 'reallocation', accountId: await acc(r.account), fromOwnerId: await own(r.owner), toOwnerId: await own(r.toOwner), amount, isLoan: r.loan };
    case 'adjustment': case 'opening':
      return { ...common, type: r.type, accountId: await acc(r.account), ownerId: await own(r.owner), amount: r.amount };
  }
}

/** True if the stored transaction already matches the imported input. */
function sameTxn(t: Txn, i: TxnInput): boolean {
  const pick = (x: Record<string, unknown>) => {
    const keys = ['type', 'date', 'description', 'notes', 'paymentMethod', 'reference', 'amount', 'accountId',
      'fromAccountId', 'toAccountId', 'ownerId', 'fromOwnerId', 'toOwnerId', 'category', 'source', 'refundOf', 'isLoan'];
    return JSON.stringify(keys.map(k => (x[k] === undefined || x[k] === '' ? null : x[k])));
  };
  const stored = { ...t } as Record<string, unknown>;
  // Refunds store resolved owner/category; inputs don't carry them.
  if (t.type === 'refund') { delete stored.ownerId; delete stored.category; }
  if (t.type === 'income' && !(i as { category?: string }).category) delete stored.category;
  return pick(stored) === pick(i as unknown as Record<string, unknown>);
}

import { useState } from 'preact/hooks';
import type { CategoryScope, CategoryType, ListKind, OwnerKind } from '../db';
import { categories, changed, incomeSources, owners, paymentMethods, toast, useRepo } from '../state';
import { OWNER_KIND_LABEL } from '../lib/format';
import { Chips, Header, Select, val } from '../ui/components';

export function More() {
  const links: [string, string, string][] = [
    ['/insights', 'Insights', 'Trends, categories, needs vs wants'],
    ['/budgets', 'Budgets', 'Monthly limits and alerts'],
    ['/business', "Mother's business", 'Takings, cash in hand, profit'],
    ['/sheet', 'View as sheet', 'Spreadsheet view of your entries'],
    ['/export', 'Export to Excel', 'Download, share or back up (.xlsx / .csv)'],
    ['/import', 'Import from Excel', 'Your old tracker sheet or an app backup'],
    ['/more/owners', 'Money owners', 'Me, business, family…'],
    ['/more/categories', 'Categories', 'Personal and business'],
    ['/more/lists', 'Payment methods & income sources', ''],
    ['/recurring', 'Recurring', 'Rent, salary, subscriptions'],
    ['/settings', 'Settings', 'Lock, reminders, backup'],
  ];
  return (
    <div class="page">
      <Header title="More" />
      <div class="card list">
        {links.map(([href, title, sub]) => (
          <a class="txn" href={href}>
            <span class="txn-main"><span class="txn-title">{title}</span>{sub && <span class="txn-sub">{sub}</span>}</span>
            <span class="muted">›</span>
          </a>
        ))}
      </div>
    </div>
  );
}

async function run(fn: () => Promise<unknown>, ok?: string) {
  try { await fn(); await changed(); if (ok) toast(ok); } catch (e) { toast((e as Error).message); }
}

// ================================================================ owners

const KINDS = Object.keys(OWNER_KIND_LABEL) as OwnerKind[];

export function Owners() {
  const repo = useRepo();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<OwnerKind>('family');

  return (
    <div class="page">
      <Header title="Money owners" back />
      <p class="muted small pad">An owner is who the money belongs to, which can differ from whose bank account holds it.</p>
      <div class="card list">
        {owners.value.map(o => (
          <div class="txn">
            <span class="txn-dot" style={{ background: o.color }} />
            <span class="txn-main">
              <span class="txn-title">{o.name}{o.archived && <em class="tag">archived</em>}</span>
              <span class="txn-sub">{OWNER_KIND_LABEL[o.kind]}</span>
            </span>
            <button class="btn small" onClick={() => {
              const n = prompt('Rename owner', o.name);
              if (n && n.trim() !== o.name) run(() => repo.owners.update(o.id, { name: n.trim() }), 'Renamed');
            }}>Rename</button>
            {o.archived
              ? <button class="btn small" onClick={() => run(() => repo.owners.update(o.id, { archived: false }))}>Restore</button>
              : o.id !== 'me' && <button class="btn small" onClick={() => run(async () => {
                  const r = await repo.owners.remove(o.id);
                  toast(r === 'archived' ? 'Archived (has history)' : 'Deleted');
                })}>Remove</button>}
          </div>
        ))}
      </div>
      <form class="card form" onSubmit={e => { e.preventDefault(); run(() => repo.owners.add(name, kind), 'Owner added').then(() => setName('')); }}>
        <input class="input" placeholder="New owner name" value={name} onInput={e => setName(val(e))} />
        <Chips wrap value={kind} onChange={setKind} options={KINDS.map(k => ({ value: k, label: OWNER_KIND_LABEL[k] }))} />
        <button class="btn primary block" disabled={!name.trim()}>Add owner</button>
      </form>
    </div>
  );
}

// ================================================================ categories

const CAT_TYPES: CategoryType[] = ['Essential', 'Non-Essential', 'Investment'];

export function Categories() {
  const repo = useRepo();
  const [scope, setScope] = useState<CategoryScope>('personal');
  const [name, setName] = useState('');
  const [type, setType] = useState<CategoryType>('Essential');
  const list = categories.value.filter(c => c.scope === scope);

  return (
    <div class="page">
      <Header title="Categories" back />
      <Chips value={scope} onChange={setScope} options={[{ value: 'personal', label: 'Personal' }, { value: 'business', label: 'Business' }]} />
      <div class="card list">
        {list.map(c => (
          <div class="txn">
            <span class="txn-dot" style={{ background: c.color }} />
            <span class="txn-main">
              <span class="txn-title">{c.name}{c.archived && <em class="tag">archived</em>}</span>
              <span class="txn-sub">{c.type}</span>
            </span>
            <button class="btn small" onClick={() => {
              const n = prompt('Rename category (updates all past entries)', c.name);
              if (n && n.trim() !== c.name) run(() => repo.categories.rename(c.name, n), 'Renamed');
            }}>Rename</button>
            {c.archived
              ? <button class="btn small" onClick={() => run(() => repo.categories.update(c.name, { archived: false }))}>Restore</button>
              : <button class="btn small" onClick={() => run(async () => {
                  const r = await repo.categories.remove(c.name);
                  toast(r === 'archived' ? 'Archived (used by entries)' : 'Deleted');
                })}>Remove</button>}
          </div>
        ))}
      </div>
      <form class="card form" onSubmit={e => { e.preventDefault(); run(() => repo.categories.add(name, type, scope), 'Category added').then(() => setName('')); }}>
        <input class="input" placeholder={`New ${scope} category`} value={name} onInput={e => setName(val(e))} />
        <Select value={type} onChange={setType} options={CAT_TYPES.map(t => ({ value: t, label: t }))} />
        <button class="btn primary block" disabled={!name.trim()}>Add category</button>
      </form>
    </div>
  );
}

// ================================================================ simple lists

export function Lists() {
  const repo = useRepo();
  const [kind, setKind] = useState<ListKind>('paymentMethod');
  const [name, setName] = useState('');
  const items = kind === 'paymentMethod' ? paymentMethods.value : incomeSources.value;

  return (
    <div class="page">
      <Header title="Lists" back />
      <Chips value={kind} onChange={setKind} options={[{ value: 'paymentMethod', label: 'Payment methods' }, { value: 'incomeSource', label: 'Income sources' }]} />
      <div class="card list">
        {items.map(i => (
          <div class="txn">
            <span class="txn-main"><span class="txn-title">{i.name}</span></span>
            <button class="btn small" onClick={() => run(() => repo.lists.setArchived(kind, i.name, true), 'Removed')}>Remove</button>
          </div>
        ))}
      </div>
      <form class="card form" onSubmit={e => { e.preventDefault(); run(() => repo.lists.add(kind, name), 'Added').then(() => setName('')); }}>
        <input class="input" placeholder="New item" value={name} onInput={e => setName(val(e))} />
        <button class="btn primary block" disabled={!name.trim()}>Add</button>
      </form>
    </div>
  );
}

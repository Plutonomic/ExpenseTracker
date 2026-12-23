import { useState } from 'preact/hooks';
import { useRoute } from 'preact-iso';
import type { AccountType, TxnFilter, TxnType } from '../db';
import { accounts, categories, owners, useData } from '../state';
import { ACCOUNT_TYPE_LABEL, TXN_LABEL } from '../lib/format';
import { Header, Money, Select, val } from '../ui/components';
import { TxnList } from '../ui/txn-list';

export function Txns() {
  const { query } = useRoute();
  const [f, setF] = useState<TxnFilter>(() => ({
    ...(query.account ? { accountId: query.account } : {}),
    ...(query.owner ? { ownerId: query.owner } : {}),
    ...(query.category ? { category: query.category } : {}),
    ...(query.from ? { from: query.from } : {}),
    ...(query.to ? { to: query.to } : {}),
  }));
  const [open, setOpen] = useState(!!(query.account || query.owner || query.category || query.from));
  const set = (p: Partial<TxnFilter>) => setF(cur => {
    const next = { ...cur, ...p } as Record<string, unknown>;
    for (const k of Object.keys(next)) if (next[k] === '' || next[k] === undefined) delete next[k];
    return next as TxnFilter;
  });
  const key = JSON.stringify(f);
  const items = useData(r => r.txns.list(f), [key]);
  const active = Object.keys(f).filter(k => k !== 'search').length;

  const totals = items?.reduce((s, t) => {
    if (t.type === 'income') s.in += t.amount;
    else if (t.type === 'expense') s.out += t.amount;
    else if (t.type === 'refund') s.out -= t.amount;
    return s;
  }, { in: 0, out: 0 });

  return (
    <div class="page">
      <Header title={query.title || 'Activity'} back={!!query.title} action={
        <button class={`btn small ${active ? 'primary' : ''}`} onClick={() => setOpen(!open)}>Filter{active ? ` (${active})` : ''}</button>
      } />
      <input class="input search" type="search" placeholder="Search description, notes, reference"
        value={f.search ?? ''} onInput={e => set({ search: val(e) })} />

      {open && (
        <div class="card filters">
          <div class="grid2">
            <label class="field"><span class="field-label">From</span>
              <input class="input" type="date" value={f.from ?? ''} onInput={e => set({ from: val(e) })} /></label>
            <label class="field"><span class="field-label">To</span>
              <input class="input" type="date" value={f.to ?? ''} onInput={e => set({ to: val(e) })} /></label>
          </div>
          <Select<TxnType> value={(f.type as TxnType) ?? ''} placeholder="All types" onChange={type => set({ type })}
            options={(Object.keys(TXN_LABEL) as TxnType[]).map(t => ({ value: t, label: TXN_LABEL[t] }))} />
          <Select value={f.accountId ?? ''} placeholder="All accounts" onChange={accountId => set({ accountId })}
            options={accounts.value.map(a => ({ value: a.id, label: a.name }))} />
          <Select<AccountType> value={f.accountType ?? ''} placeholder="All account types" onChange={accountType => set({ accountType })}
            options={(Object.keys(ACCOUNT_TYPE_LABEL) as AccountType[]).map(t => ({ value: t, label: ACCOUNT_TYPE_LABEL[t] }))} />
          <Select value={f.ownerId ?? ''} placeholder="All owners" onChange={ownerId => set({ ownerId })}
            options={owners.value.map(o => ({ value: o.id, label: o.name }))} />
          <Select value={f.category ?? ''} placeholder="All categories" onChange={category => set({ category })}
            options={categories.value.map(c => ({ value: c.name, label: c.name }))} />
          <button class="btn block" onClick={() => setF({})}>Clear filters</button>
        </div>
      )}

      {totals && (totals.in || totals.out) ? (
        <div class="totals">
          <span>In <Money value={totals.in} /></span>
          <span>Out <Money value={totals.out} /></span>
          <span class="muted small">{items!.length} entries</span>
        </div>
      ) : null}

      <TxnList items={items} empty={active || f.search ? 'Nothing matches these filters.' : 'No transactions yet. Tap + to add one.'} />
    </div>
  );
}

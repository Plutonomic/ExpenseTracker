import { useMemo, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import type { Txn, TxnType } from '../db';
import { accountById, activeOwners, ownerById, useData } from '../state';
import { TXN_LABEL, monthEnd, monthStart, todayISO } from '../lib/format';
import { formatINR } from '../lib/money';
import { Chips, Header, Select } from '../ui/components';

type Col = 'date' | 'type' | 'description' | 'category' | 'account' | 'owner' | 'amount';
const COLS: { key: Col; label: string; width: number; num?: boolean }[] = [
  { key: 'date', label: 'Date', width: 96 },
  { key: 'type', label: 'Type', width: 96 },
  { key: 'description', label: 'Description', width: 200 },
  { key: 'category', label: 'Category / Source', width: 150 },
  { key: 'account', label: 'Account', width: 190 },
  { key: 'owner', label: 'Owner', width: 140 },
  { key: 'amount', label: 'Amount', width: 110, num: true },
];
const ROW_H = 38;
/** Preact 11 does not add "px" to numeric styles. */
const px = (n: number) => `${n}px`;
const WIDTH = COLS.reduce((s, c) => s + c.width, 0);

interface Row { id: string; date: string; type: string; description: string; category: string; account: string; owner: string; amount: number; t: Txn }

function toRow(t: Txn): Row {
  const acc = (id?: string) => accountById(id)?.name ?? '';
  const own = (id?: string) => ownerById(id)?.name ?? '';
  const signed = t.type === 'expense' ? -t.amount : t.amount;
  return {
    id: t.id, t, date: t.date, type: TXN_LABEL[t.type], description: t.description,
    category: t.type === 'income' ? t.source : t.category ?? '',
    account: t.type === 'transfer' ? `${acc(t.fromAccountId)} → ${acc(t.toAccountId)}` : acc(t.accountId),
    owner: t.type === 'reallocation' ? `${own(t.fromOwnerId)} → ${own(t.toOwnerId)}` : own(t.ownerId),
    amount: signed,
  };
}

export function SheetView() {
  const { route } = useLocation();
  const [period, setPeriod] = useState<'month' | 'year' | 'all'>('month');
  const [ownerId, setOwnerId] = useState('');
  const [type, setType] = useState<TxnType | ''>('');
  const [sort, setSort] = useState<{ col: Col; dir: 1 | -1 }>({ col: 'date', dir: -1 });
  const [scrollTop, setScrollTop] = useState(0);

  const t = todayISO();
  const range = period === 'month' ? { from: monthStart(t), to: monthEnd(t) }
    : period === 'year' ? { from: `${t.slice(0, 4)}-01-01`, to: `${t.slice(0, 4)}-12-31` } : {};
  const txns = useData(r => r.txns.list({ ...range, ownerId: ownerId || undefined, type: type || undefined }), [period, ownerId, type]);

  const rows = useMemo(() => {
    const list = (txns ?? []).map(toRow);
    const { col, dir } = sort;
    return list.sort((a, b) => {
      const x = a[col], y = b[col];
      const c = typeof x === 'number' ? x - (y as number) : String(x).localeCompare(String(y));
      return c * dir || b.t.createdAt - a.t.createdAt;
    });
  }, [txns, sort]);

  const totals = useMemo(() => {
    let inc = 0, exp = 0;
    for (const r of rows) {
      if (r.t.type === 'income') inc += r.t.amount;
      else if (r.t.type === 'expense') exp += r.t.amount;
      else if (r.t.type === 'refund') exp -= r.t.amount;
    }
    return { inc, exp };
  }, [rows]);

  // Windowing: render only rows near the viewport.
  const viewH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - 10);
  const end = Math.min(rows.length, start + Math.ceil(viewH / ROW_H) + 20);

  const head = (c: typeof COLS[number]) => (
    <button
      class={`th ${c.num ? 'num' : ''}`} style={{ width: px(c.width) }}
      onClick={() => setSort(s => ({ col: c.key, dir: s.col === c.key ? (s.dir === 1 ? -1 : 1) : c.key === 'date' || c.num ? -1 : 1 }))}
      aria-sort={sort.col === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
    >{c.label}{sort.col === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</button>
  );

  return (
    <div class="page">
      <Header title="Sheet view" back action={<a class="btn small" href="/export">Export</a>} />
      <Chips value={period} onChange={setPeriod} options={[
        { value: 'month', label: 'This month' }, { value: 'year', label: 'This year' }, { value: 'all', label: 'All' },
      ]} />
      <div class="grid2">
        <Select value={ownerId} onChange={setOwnerId} placeholder="All owners" options={activeOwners().map(o => ({ value: o.id, label: o.name }))} />
        <Select<TxnType> value={type} onChange={setType} placeholder="All types"
          options={(Object.keys(TXN_LABEL) as TxnType[]).map(k => ({ value: k, label: TXN_LABEL[k] }))} />
      </div>
      <div class="totals">
        <span>{rows.length} rows</span>
        <span>In <b class="pos">{formatINR(totals.inc)}</b></span>
        <span>Out <b>{formatINR(totals.exp)}</b></span>
      </div>

      <div class="sheet" onScroll={e => setScrollTop(e.currentTarget.scrollTop)} role="table" aria-rowcount={rows.length + 1}>
        <div class="sheet-inner" style={{ width: px(WIDTH) }}>
          <div class="tr thead" role="row">{COLS.map(head)}</div>
          <div style={{ height: px(rows.length * ROW_H), position: 'relative' }}>
            {rows.slice(start, end).map((r, i) => (
              <div class="tr" role="row" style={{ top: px((start + i) * ROW_H), height: px(ROW_H) }} onClick={() => route(`/txn/${r.id}`)}>
                {COLS.map(c => (
                  <span role="cell" class={`td ${c.num ? 'num' : ''} ${c.key === 'amount' ? (r.amount < 0 ? 'neg' : r.t.type === 'income' || r.t.type === 'refund' ? 'pos' : '') : ''}`} style={{ width: px(c.width) }}>
                    {c.key === 'amount' ? formatINR(r.amount) : r[c.key]}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      {!rows.length && txns && <p class="empty">No rows for this selection.</p>}
    </div>
  );
}

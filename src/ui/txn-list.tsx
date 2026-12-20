import type { Txn } from '../db';
import { accountById, ownerById } from '../state';
import { TXN_LABEL, dayLabel, direction, effectOn } from '../lib/format';
import { Money, Empty } from './components';
import { OWNER } from '../db';

function subtitle(t: Txn): string {
  const acc = (id?: string) => accountById(id)?.name ?? '?';
  const owner = (id?: string) => ownerById(id)?.name ?? '?';
  const ownerTag = t.ownerId && t.ownerId !== OWNER.me ? ` · ${owner(t.ownerId)}` : '';
  switch (t.type) {
    case 'transfer': return `${acc(t.fromAccountId)} → ${acc(t.toAccountId)}${ownerTag}`;
    case 'reallocation': return `${owner(t.fromOwnerId)} → ${owner(t.toOwnerId)} in ${acc(t.accountId)}${t.isLoan ? ' · loan' : ''}`;
    case 'income': return `${t.source} · ${acc(t.accountId)}${ownerTag}`;
    default: return `${t.category ?? TXN_LABEL[t.type]} · ${acc(t.accountId)}${ownerTag}`;
  }
}

export function TxnRow({ t, accountId }: { t: Txn; accountId?: string }) {
  const amount = accountId ? effectOn(t, accountId) : direction(t) === 'out' ? -Math.abs(t.amount) : direction(t) === 'in' ? Math.abs(t.amount) : t.amount;
  const title = t.description || t.category || TXN_LABEL[t.type];
  return (
    <a class="txn" href={`/txn/${t.id}`}>
      <span class={`txn-dot ${t.type}`} aria-hidden="true" />
      <span class="txn-main">
        <span class="txn-title">{title}</span>
        <span class="txn-sub">{subtitle(t)}</span>
      </span>
      <Money value={amount} signed={direction(t) !== 'neutral' || !!accountId} />
    </a>
  );
}

/** Transactions grouped by day. */
export function TxnList({ items, accountId, empty = 'No transactions yet.' }: { items: Txn[] | undefined; accountId?: string; empty?: string }) {
  if (!items) return <p class="muted pad">Loading…</p>;
  if (!items.length) return <Empty>{empty}</Empty>;
  const groups: [string, Txn[]][] = [];
  for (const t of items) {
    const last = groups[groups.length - 1];
    if (last && last[0] === t.date) last[1].push(t);
    else groups.push([t.date, [t]]);
  }
  return (
    <div class="txn-groups">
      {groups.map(([date, rows]) => (
        <section>
          <h3 class="day">{dayLabel(date)}</h3>
          <div class="card list">{rows.map(t => <TxnRow t={t} accountId={accountId} />)}</div>
        </section>
      ))}
    </div>
  );
}

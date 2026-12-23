import { useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import type { Account, AccountType, Paise } from '../db';
import {
  accountById, accounts, activeOwners, changed, ownerById, owners, toast, useData, useRepo,
} from '../state';
import { ACCOUNT_TYPE_LABEL, longDate, todayISO } from '../lib/format';
import { formatINR, fromPaise, toPaise } from '../lib/money';
import { Card, Chips, Empty, Field, Header, Money, Select, SplitBar, val } from '../ui/components';
import { TxnList } from '../ui/txn-list';

const TYPE_ORDER: AccountType[] = ['savings', 'current', 'wallet', 'cash', 'credit_card', 'other'];

// ================================================================ list

export function Accounts() {
  const data = useData(r => r.reports.balances());
  const [showArchived, setShowArchived] = useState(false);
  const list = accounts.value.filter(a => showArchived || a.status === 'active');
  const groups = TYPE_ORDER.map(t => [t, list.filter(a => a.type === t)] as const).filter(([, l]) => l.length);
  const bal = (id: string) => data?.byAccount[id]?.balance ?? 0;

  return (
    <div class="page">
      <Header title="Accounts" action={<a class="btn small primary" href="/accounts/new">Add</a>} />
      {groups.map(([type, items]) => (
        <section>
          <h3 class="day">{ACCOUNT_TYPE_LABEL[type]}</h3>
          <div class="card list">
            {items.map(a => (
              <a class="txn" href={`/account/${a.id}`}>
                <span class="txn-main">
                  <span class="txn-title">{a.name}{a.status === 'archived' && <em class="tag">archived</em>}</span>
                  <span class="txn-sub">{a.institution || ACCOUNT_TYPE_LABEL[a.type]} · {ownerById(a.holderOwnerId)?.name}</span>
                </span>
                {a.type === 'credit_card'
                  ? <span class="right"><Money value={Math.max(0, -bal(a.id))} /><small class="muted">outstanding</small></span>
                  : <Money value={bal(a.id)} />}
              </a>
            ))}
          </div>
        </section>
      ))}
      {!groups.length && <Empty>No accounts yet.</Empty>}
      <label class="check pad"><input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.currentTarget.checked)} /> Show archived</label>
    </div>
  );
}

// ================================================================ detail

export function AccountDetail() {
  const { params } = useRoute();
  const id = params.id;
  const acc = accountById(id);
  const balance = useData(r => r.accounts.balance(id), [id]);
  const card = useData(r => acc?.type === 'credit_card' ? r.accounts.cardStatus(id) : Promise.resolve(null), [id]);
  const history = useData(r => r.txns.list({ accountId: id }), [id]);
  const [reconciling, setReconciling] = useState(false);

  if (!acc) return <><Header title="Account" back /><Empty>Account not found.</Empty></>;
  const parts = Object.entries(balance?.byOwner ?? {}).map(([oid, v]) => {
    const o = ownerById(oid);
    return { label: o?.name ?? '?', value: v, color: o?.color ?? '#888' };
  });

  return (
    <div class="page">
      <Header title={acc.name} back action={<a class="btn small" href={`/account/${id}/edit`}>Edit</a>} />

      <Card class="hero">
        {card ? (
          <>
            <span class="muted small">Outstanding</span>
            <Money value={card.outstanding} class="big" />
            <div class="stats">
              <div><span class="muted small">Available</span><Money value={card.available} /></div>
              <div><span class="muted small">Limit</span><Money value={card.limit} /></div>
            </div>
            <div class="stats">
              <div><span class="muted small">Statement {longDate(card.statementDate)}</span><Money value={card.statementAmount} /></div>
              <div><span class="muted small">Due {longDate(card.dueDate)}</span><Money value={card.dueAmount} class={card.dueAmount ? 'neg' : ''} /></div>
            </div>
            {!card.limit && <p class="note">Set the credit limit in Edit to see available credit.</p>}
          </>
        ) : (
          <>
            <span class="muted small">Balance</span>
            <Money value={balance?.balance ?? 0} class="big" />
          </>
        )}
        {parts.length > 0 && <SplitBar parts={parts} />}
      </Card>

      <div class="row-actions">
        <a class="btn" href={`/add?account=${id}`}>Add entry</a>
        {card
          ? <a class="btn" href={`/add?cardBill=1&to=${id}`}>Pay bill</a>
          : <a class="btn" href={`/add?type=transfer&account=${id}`}>Transfer</a>}
        <button class="btn" onClick={() => setReconciling(!reconciling)}>Reconcile</button>
      </div>

      {reconciling && <Reconcile account={acc} />}

      <h3 class="day">History</h3>
      <TxnList items={history} accountId={id} />
    </div>
  );
}

function Reconcile({ account }: { account: Account }) {
  const repo = useRepo();
  const recs = useData(r => r.reconcile.list(account.id), [account.id]);
  const isCard = account.type === 'credit_card';
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [ownerId, setOwnerId] = useState(account.defaultOwnerId);

  async function record() {
    const p = toPaise(amount);
    if (Number.isNaN(p)) return toast('Enter the actual amount');
    // Cards: user enters outstanding (positive); the ledger stores it as a negative balance.
    const rec = await repo.reconcile.record(account.id, isCard ? -p : p, date);
    await changed();
    toast(rec.diff === 0 ? 'Matches. All good.' : `Difference: ${formatINR(rec.diff)}`);
    setAmount('');
  }

  async function adjust(recId: string) {
    if (!confirm('Add an adjustment entry for this difference? Your other transactions are not changed.')) return;
    try {
      await repo.reconcile.resolveWithAdjustment(recId, ownerId);
      await changed();
      toast('Adjustment added');
    } catch (e) { toast((e as Error).message); }
  }

  const shown = (v: Paise) => (isCard ? -v : v);

  return (
    <Card class="reconcile">
      <p class="muted small">Enter the {isCard ? 'outstanding shown by your card app' : 'balance shown by your bank/cash count'}. Nothing changes unless you choose to adjust.</p>
      <div class="grid2">
        <Field label={isCard ? 'Actual outstanding' : 'Actual balance'}>
          <input class="input" inputMode="decimal" value={amount} onInput={e => setAmount(val(e))} />
        </Field>
        <Field label="As of"><input class="input" type="date" value={date} onInput={e => setDate(val(e))} /></Field>
      </div>
      <button class="btn primary block" onClick={record}>Compare</button>

      {recs?.map(r => (
        <div class="rec">
          <div><b>{longDate(r.date)}</b> <span class="muted small">actual {formatINR(shown(r.actual))} · app {formatINR(shown(r.computed))}</span></div>
          {r.diff === 0 ? <span class="pos small">Matched</span>
            : r.resolvedByTxId ? <a class="small" href={`/txn/${r.resolvedByTxId}`}>Adjusted {formatINR(shown(r.diff))}</a>
            : (
              <div class="rec-actions">
                <span class="neg small">Off by {formatINR(shown(r.diff))}</span>
                <a class="btn small" href={`/txns?account=${account.id}`}>Investigate</a>
                <select class="input small" value={ownerId} onChange={e => setOwnerId(e.currentTarget.value)} aria-label="Owner for adjustment">
                  {activeOwners().map(o => <option value={o.id}>{o.name}</option>)}
                </select>
                <button class="btn small" onClick={() => adjust(r.id)}>Adjust</button>
              </div>
            )}
        </div>
      ))}
    </Card>
  );
}

// ================================================================ add / edit

interface Opening { ownerId: string; amount: string }

export function AccountForm() {
  const { params } = useRoute();
  const { route } = useLocation();
  const repo = useRepo();
  const existing = params.id ? accountById(params.id) : undefined;
  const [a, setA] = useState({
    name: existing?.name ?? '', institution: existing?.institution ?? '', type: existing?.type ?? 'savings' as AccountType,
    holderOwnerId: existing?.holderOwnerId ?? owners.value[0]?.id ?? '', defaultOwnerId: existing?.defaultOwnerId ?? owners.value[0]?.id ?? '',
    description: existing?.description ?? '',
    limit: existing?.card ? String(fromPaise(existing.card.limit)) : '', statementDay: String(existing?.card?.statementDay ?? 1),
    dueDays: String(existing?.card?.dueDays ?? 20),
  });
  const [openings, setOpenings] = useState<Opening[]>([{ ownerId: owners.value[0]?.id ?? '', amount: '' }]);
  const set = (p: Partial<typeof a>) => setA(cur => ({ ...cur, ...p }));
  const isCard = a.type === 'credit_card';

  async function save() {
    try {
      const card = isCard
        ? { limit: toPaise(a.limit || '0'), statementDay: Number(a.statementDay), dueDays: Number(a.dueDays) }
        : undefined;
      const fields = {
        name: a.name, institution: a.institution, type: a.type, holderOwnerId: a.holderOwnerId,
        defaultOwnerId: a.defaultOwnerId, description: a.description, ...(card ? { card } : {}),
      };
      if (existing) {
        await repo.accounts.update(existing.id, { ...fields, card });
        await changed();
        toast('Account updated');
        history.back();
      } else {
        // Cards: opening is entered as outstanding, stored as a negative balance.
        const opening = openings
          .map(o => ({ ownerId: o.ownerId, amount: toPaise(o.amount || '0') * (isCard ? -1 : 1) }))
          .filter(o => o.amount);
        if (opening.some(o => Number.isNaN(o.amount))) return toast('Check the opening amounts');
        const acc = await repo.accounts.add(fields, opening);
        await changed();
        toast('Account added');
        route(`/account/${acc.id}`, true);
      }
    } catch (e) { toast((e as Error).message); }
  }

  async function archiveOrDelete() {
    if (!existing) return;
    const restoring = existing.status === 'archived';
    if (restoring) {
      await repo.accounts.update(existing.id, { status: 'active' });
    } else {
      if (!confirm(`Remove ${existing.name}? If it has transactions it is archived (history kept).`)) return;
      const r = await repo.accounts.remove(existing.id);
      toast(r === 'deleted' ? 'Account deleted' : 'Account archived');
    }
    await changed();
    route('/accounts', true);
  }

  const ownerOpts = activeOwners().map(o => ({ value: o.id, label: o.name, color: o.color }));

  return (
    <div class="page">
      <Header title={existing ? 'Edit account' : 'New account'} back />
      <form class="form" onSubmit={e => { e.preventDefault(); save(); }}>
        <Field label="Account name"><input class="input" required value={a.name} onInput={e => set({ name: val(e) })} placeholder="e.g. HDFC Savings" /></Field>
        <Field label="Bank / provider"><input class="input" value={a.institution} onInput={e => set({ institution: val(e) })} /></Field>
        <Field group label="Type">
          <Chips wrap value={a.type} onChange={type => set({ type })}
            options={TYPE_ORDER.map(t => ({ value: t, label: ACCOUNT_TYPE_LABEL[t] }))} />
        </Field>
        {isCard && (
          <div class="grid3">
            <Field label="Credit limit"><input class="input" inputMode="decimal" value={a.limit} onInput={e => set({ limit: val(e) })} /></Field>
            <Field label="Statement day"><input class="input" type="number" min={1} max={28} value={a.statementDay} onInput={e => set({ statementDay: val(e) })} /></Field>
            <Field label="Due after (days)"><input class="input" type="number" min={0} max={60} value={a.dueDays} onInput={e => set({ dueDays: val(e) })} /></Field>
          </div>
        )}
        <Field group label="Account holder" hint="Whose name the account is in">
          <Chips wrap value={a.holderOwnerId} onChange={holderOwnerId => set({ holderOwnerId })} options={ownerOpts} />
        </Field>
        <Field group label="Default money owner" hint="Pre-selected when you add entries; you can change it per entry">
          <Chips wrap value={a.defaultOwnerId} onChange={defaultOwnerId => set({ defaultOwnerId })} options={ownerOpts} />
        </Field>

        {!existing && (
          <Field group label={isCard ? 'Current outstanding' : 'Opening balance'} hint="Split it if the money belongs to more than one owner">
            {openings.map((o, i) => (
              <div class="opening-row">
                <input class="input" inputMode="decimal" placeholder="0" value={o.amount}
                  onInput={e => setOpenings(openings.map((x, j) => j === i ? { ...x, amount: val(e) } : x))} />
                <Select value={o.ownerId} onChange={ownerId => setOpenings(openings.map((x, j) => j === i ? { ...x, ownerId } : x))}
                  options={ownerOpts} />
              </div>
            ))}
            <button type="button" class="btn small" onClick={() => setOpenings([...openings, { ownerId: ownerOpts[1]?.value ?? '', amount: '' }])}>+ Split with another owner</button>
          </Field>
        )}

        <Field label="Description"><input class="input" value={a.description} onInput={e => set({ description: val(e) })} /></Field>
        {existing && <p class="muted small">To change the balance, add an opening/adjustment entry or use Reconcile.</p>}
        <button class="btn primary block" type="submit">{existing ? 'Save' : 'Add account'}</button>
        {existing && (
          <button type="button" class="btn danger block" onClick={archiveOrDelete}>
            {existing.status === 'archived' ? 'Restore account' : 'Archive / delete'}
          </button>
        )}
      </form>
    </div>
  );
}

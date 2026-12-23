import { useEffect, useMemo, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { OWNER, ValidationError, type Txn, type TxnInput, type TxnType } from '../db';
import {
  accountById, activeAccounts, activeOwners, categories, changed, incomeSources, ownerById,
  paymentMethods, toast, useRepo,
} from '../state';
import { formatINR, fromPaise, toPaise } from '../lib/money';
import { TXN_LABEL, todayISO } from '../lib/format';
import { checkBudgetAlert, notifyNow } from '../lib/alerts';
import { compressImage } from '../lib/image';
import type { Freq } from '../db/recurrence';
import { Chips, Field, Header, Select, val, type ChipOption } from '../ui/components';

/** Flat form state covering every transaction type. */
interface Form {
  type: TxnType;
  /** UI-only variant of transfer that targets a credit card. */
  cardBill: boolean;
  date: string;
  amount: string;
  negative: boolean; // adjustment / opening sign
  description: string;
  notes: string;
  reference: string;
  paymentMethod: string;
  category: string;
  source: string;
  accountId: string;
  toAccountId: string;
  ownerId: string;
  toOwnerId: string;
  isLoan: boolean;
  refundOf: string;
  ownerTouched: boolean;
}

const blank = (): Form => {
  const acc = activeAccounts().find(a => a.type !== 'credit_card') ?? activeAccounts()[0];
  return {
    type: 'expense', cardBill: false, date: todayISO(), amount: '', negative: false, description: '', notes: '',
    reference: '', paymentMethod: paymentMethods.value[0]?.name ?? '', category: '', source: incomeSources.value[0]?.name ?? '',
    accountId: acc?.id ?? '', toAccountId: '', ownerId: acc?.defaultOwnerId ?? OWNER.me, toOwnerId: '',
    isLoan: false, refundOf: '', ownerTouched: false,
  };
};

function fromTxn(t: Txn): Form {
  const f = blank();
  const common = {
    ...f, type: t.type, date: t.date, amount: String(fromPaise(Math.abs(t.amount))), negative: t.amount < 0,
    description: t.description, notes: t.notes, reference: t.reference ?? '', paymentMethod: t.paymentMethod ?? '',
    ownerTouched: true,
  };
  switch (t.type) {
    case 'income': return { ...common, accountId: t.accountId, ownerId: t.ownerId, source: t.source, category: t.category ?? '' };
    case 'expense': return { ...common, accountId: t.accountId, ownerId: t.ownerId, category: t.category };
    case 'transfer': return {
      ...common, accountId: t.fromAccountId, toAccountId: t.toAccountId, ownerId: t.ownerId,
      cardBill: accountById(t.toAccountId)?.type === 'credit_card',
    };
    case 'refund': return { ...common, refundOf: t.refundOf, accountId: t.accountId ?? '' };
    case 'reallocation': return { ...common, accountId: t.accountId, ownerId: t.fromOwnerId, toOwnerId: t.toOwnerId, isLoan: t.isLoan };
    case 'adjustment': case 'opening': return { ...common, accountId: t.accountId, ownerId: t.ownerId };
  }
}

function toInput(f: Form): TxnInput {
  const amount = toPaise(f.amount);
  if (!(amount > 0)) throw new ValidationError('Enter an amount');
  const common = {
    date: f.date, description: f.description, notes: f.notes,
    reference: f.reference || undefined, paymentMethod: f.paymentMethod || undefined,
  };
  switch (f.type) {
    case 'income': return { ...common, type: 'income', accountId: f.accountId, ownerId: f.ownerId, amount, source: f.source, category: f.category || undefined };
    case 'expense':
      if (!f.category) throw new ValidationError('Choose a category');
      return { ...common, type: 'expense', accountId: f.accountId, ownerId: f.ownerId, amount, category: f.category };
    case 'transfer':
      if (!f.toAccountId) throw new ValidationError('Choose where the money goes');
      return { ...common, type: 'transfer', fromAccountId: f.accountId, toAccountId: f.toAccountId, ownerId: f.ownerId, amount };
    case 'refund': return { ...common, type: 'refund', refundOf: f.refundOf, amount, accountId: f.accountId || undefined };
    case 'reallocation':
      if (!f.toOwnerId) throw new ValidationError('Choose the new owner');
      return { ...common, type: 'reallocation', accountId: f.accountId, fromOwnerId: f.ownerId, toOwnerId: f.toOwnerId, amount, isLoan: f.isLoan };
    case 'adjustment': case 'opening':
      return { ...common, type: f.type, accountId: f.accountId, ownerId: f.ownerId, amount: f.negative ? -amount : amount };
  }
}

type Kind = 'expense' | 'income' | 'transfer' | 'cardBill' | 'reallocation';
const KINDS: ChipOption<Kind>[] = [
  { value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' }, { value: 'cardBill', label: 'Card bill' },
  { value: 'reallocation', label: 'Owner move' },
];

export function TxnForm() {
  const { params, query } = useRoute();
  const { route } = useLocation();
  const repo = useRepo();
  const editId = params.id as string | undefined;
  const [f, setF] = useState<Form | null>(editId ? null : null);
  const [original, setOriginal] = useState<Txn | null>(null);
  const [refundable, setRefundable] = useState<Txn | null>(null);
  const [busy, setBusy] = useState(false);
  const [repeat, setRepeat] = useState<'none' | Freq>('none');
  // Receipt photo: `changed` tracks whether it must be saved/removed.
  const [receipt, setReceipt] = useState<{ blob: Blob | null; url: string | null; changed: boolean }>({ blob: null, url: null, changed: false });
  useEffect(() => {
    if (!editId) return;
    repo.receipts.get(editId).then(r => r && setReceipt({ blob: r.blob, url: URL.createObjectURL(r.blob), changed: false }));
  }, [editId]);
  useEffect(() => () => { if (receipt.url) URL.revokeObjectURL(receipt.url); }, [receipt.url]);

  async function pickReceipt(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const blob = await compressImage(file);
      setReceipt({ blob, url: URL.createObjectURL(blob), changed: true });
    } catch (err) { toast((err as Error).message); }
  }

  // Initialise: edit existing, refund of an expense, or new with query presets.
  useEffect(() => {
    (async () => {
      if (editId) {
        const t = await repo.txns.get(editId);
        if (!t) { toast('Transaction not found'); history.back(); return; }
        setOriginal(t);
        setF(fromTxn(t));
        if (t.type === 'refund') setRefundable((await repo.txns.get(t.refundOf)) ?? null);
        return;
      }
      const base = blank();
      if (query.refundOf) {
        const orig = await repo.txns.get(query.refundOf);
        if (orig?.type !== 'expense') { toast('Can only refund an expense'); history.back(); return; }
        setRefundable(orig);
        setF({ ...base, type: 'refund', refundOf: orig.id, accountId: orig.accountId, description: `Refund: ${orig.description}` });
        return;
      }
      const type = (query.type as TxnType) || 'expense';
      const acc = query.account ? accountById(query.account) : undefined;
      const next = { ...base, type };
      if (acc) Object.assign(next, { accountId: acc.id, ownerId: acc.defaultOwnerId });
      if (query.owner) Object.assign(next, { ownerId: query.owner, ownerTouched: true });
      if (query.to) next.toAccountId = query.to;
      if (query.method) next.paymentMethod = query.method;
      if (query.cardBill) {
        Object.assign(next, { type: 'transfer', cardBill: true });
        next.accountId = activeAccounts().find(a => a.type === 'savings' || a.type === 'current')?.id ?? next.accountId;
      }
      setF(next);
    })();
  }, [editId, query.refundOf, query.type, query.account]);

  const [sugOpen, setSugOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<Awaited<ReturnType<typeof repo.txns.suggestions>>>([]);
  useEffect(() => { repo.txns.suggestions(50).then(setSuggestions); }, []);

  const ownerKind = ownerById(f?.ownerId)?.kind;
  const catOptions = useMemo(() => {
    const scope = ownerKind === 'business' ? 'business' : 'personal';
    return categories.value.filter(c => !c.archived && c.scope === scope)
      .map(c => ({ value: c.name, label: c.name, color: c.color }));
  }, [ownerKind, categories.value]);

  if (!f) return <><Header title={editId ? 'Transaction' : 'Add'} back /><p class="muted pad">Loading…</p></>;

  const set = (patch: Partial<Form>) => setF(cur => ({ ...cur!, ...patch }));
  const setAccount = (accountId: string) => {
    const acc = accountById(accountId);
    set({ accountId, ...(f.ownerTouched || !acc ? {} : { ownerId: acc.defaultOwnerId }) });
  };
  const kind: Kind | null = f.type === 'transfer' ? (f.cardBill ? 'cardBill' : 'transfer')
    : (['expense', 'income', 'reallocation'] as TxnType[]).includes(f.type) ? f.type as Kind : null;
  const setKind = (k: Kind) => {
    if (k === 'cardBill') {
      const card = activeAccounts().find(a => a.type === 'credit_card');
      const bank = activeAccounts().find(a => a.type === 'savings' || a.type === 'current');
      set({ type: 'transfer', cardBill: true, toAccountId: card?.id ?? '', accountId: bank?.id ?? f.accountId, description: f.description || 'Card bill payment' });
    } else {
      set({ type: k, cardBill: false, toAccountId: k === 'transfer' && f.cardBill ? '' : f.toAccountId });
    }
  };

  const accs = activeAccounts();
  // Keep the edited transaction's (possibly archived) accounts selectable.
  const accOptions = (filter: (a: typeof accs[number]) => boolean = () => true) => {
    const list = accs.filter(filter);
    for (const id of [f.accountId, f.toAccountId]) {
      const a = accountById(id);
      if (a && !list.includes(a) && filter(a)) list.push(a);
    }
    return list.map(a => ({ value: a.id, label: a.name }));
  };
  const ownerOpts = activeOwners().map(o => ({ value: o.id, label: o.name, color: o.color }));

  const pickSuggestion = (desc: string) => {
    setSugOpen(false);
    set({ description: desc });
    applySuggestion(desc);
  };
  const q = f.description.trim().toLowerCase();
  const matches = suggestions
    .filter(x => x.description && (!q || x.description.toLowerCase().includes(q)) && x.description.toLowerCase() !== q)
    .slice(0, 6);

  const applySuggestion = (desc: string) => {
    const s = suggestions.find(x => x.description.toLowerCase() === desc.toLowerCase());
    if (!s || f.type !== 'expense') return;
    const acc = accountById(s.accountId);
    set({
      category: f.category || s.category,
      paymentMethod: s.paymentMethod || f.paymentMethod,
      ...(acc?.status === 'active' && !original ? { accountId: s.accountId, ownerId: s.ownerId } : {}),
      amount: f.amount || String(fromPaise(s.amount)),
    });
  };

  /** Leave the form: close the keyboard and any open list, then go back (or home if there is nowhere to go back to). */
  const leave = () => {
    setSugOpen(false);
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (history.length > 1) history.back(); else route('/', true);
  };

  async function save() {
    if (busy) return;
    setSugOpen(false);
    setBusy(true);
    try {
      const input = toInput(f!);
      if (!original) {
        const dups = await repo.txns.findDuplicates(input);
        if (dups.length && !confirm(`A ${formatINR(input.amount)} ${TXN_LABEL[input.type].toLowerCase()} on this account and date already exists (${dups[0].description || 'no description'}). Save anyway?`)) {
          return;
        }
        if (repeat !== 'none') {
          const s = await repo.recurring.add({
            name: input.description || (input.type === 'expense' ? input.category : TXN_LABEL[input.type]),
            template: input, rule: { freq: repeat, interval: 1, start: input.date },
          });
          const { posted } = await repo.recurring.runDue();
          const first = posted.find(p => p.recurringId === s.id);
          if (first && receipt.blob) await repo.receipts.put(first.id, receipt.blob);
          toast(first ? 'Saved and scheduled' : `Scheduled. First entry on ${s.nextDate}`);
        } else {
          const t = await repo.txns.add(input);
          if (receipt.blob) await repo.receipts.put(t.id, receipt.blob);
          toast('Saved');
        }
      } else {
        await repo.txns.update(original.id, input);
        if (receipt.changed) {
          if (receipt.blob) await repo.receipts.put(original.id, receipt.blob);
          else await repo.receipts.remove(original.id);
        }
        toast('Updated');
      }
      await changed();
      if (input.type === 'expense') {
        const alert = await checkBudgetAlert(repo, input.ownerId, input.category, input.date);
        if (alert && !(await notifyNow(alert.title, alert.body))) toast(`${alert.title}. ${alert.body}`);
      }
      leave();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!original || !confirm('Delete this transaction? Account balances will be recalculated.')) return;
    try {
      await repo.txns.remove(original.id);
      await changed();
      toast('Deleted');
      leave();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  }

  const title = original ? `Edit ${TXN_LABEL[original.type].toLowerCase()}` : f.type === 'refund' ? 'Refund' : 'Add';
  const isSigned = f.type === 'adjustment' || f.type === 'opening';

  return (
    <div class="page">
      <Header title={title} back />
      <form class="form" onSubmit={e => { e.preventDefault(); save(); }}>
        {kind && <Chips options={KINDS} value={kind} onChange={setKind} />}

        {f.type === 'refund' && refundable && (
          <p class="note">Refund of <b>{refundable.description || refundable.category}</b> ({formatINR(refundable.amount)}, {refundable.date}). It reduces that category's spending.</p>
        )}

        <div class="amount-row">
          {isSigned && (
            <button type="button" class="chip on" onClick={() => set({ negative: !f.negative })}>{f.negative ? '−' : '+'}</button>
          )}
          <span class="currency">₹</span>
          <input
            class="amount" inputMode="decimal" placeholder="0" autoFocus={!original}
            value={f.amount} onInput={e => set({ amount: val(e).replace(/[^\d.,]/g, '') })}
            aria-label="Amount"
          />
        </div>

        {(f.type === 'expense' || f.type === 'income') && (
          <Field label="Description">
            <div class="suggest">
              <input class="input" value={f.description} autoComplete="off" role="combobox"
                aria-expanded={sugOpen && matches.length > 0} aria-controls="desc-suggestions"
                onInput={e => { set({ description: val(e) }); setSugOpen(true); }}
                onFocus={() => setSugOpen(true)}
                onBlur={() => setSugOpen(false)}
                onKeyDown={e => { if (e.key === 'Escape') setSugOpen(false); }} />
              {sugOpen && matches.length > 0 && (
                <ul class="suggest-list" id="desc-suggestions" role="listbox">
                  {matches.map(m => (
                    <li role="option" aria-selected={false}
                      // mousedown, not click: fires before the input blurs and closes the list
                      onMouseDown={e => { e.preventDefault(); pickSuggestion(m.description); }}>
                      <span>{m.description}</span>
                      {m.category && <span class="muted small">{m.category}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Field>
        )}

        {f.type === 'expense' && (
          <Field group label="Category"><Chips wrap options={catOptions} value={f.category} onChange={category => set({ category })} /></Field>
        )}

        {f.type === 'income' && (
          <Field group label="Source">
            <Chips wrap options={incomeSources.value.map(s => ({ value: s.name, label: s.name }))} value={f.source} onChange={source => set({ source })} />
          </Field>
        )}

        {f.type === 'refund' ? (
          <Field label="Refunded to" hint="Defaults to the account the purchase was made on">
            <Select value={f.accountId} onChange={accountId => set({ accountId })} options={accOptions()} />
          </Field>
        ) : (
          <Field label={f.type === 'transfer' ? 'From account' : f.type === 'reallocation' ? 'In account' : 'Account'}>
            <Select value={f.accountId} onChange={setAccount}
              options={accOptions(a => !(f.cardBill && a.type === 'credit_card'))} />
          </Field>
        )}

        {f.type === 'transfer' && (
          <Field label={f.cardBill ? 'Credit card' : 'To account'}>
            <Select value={f.toAccountId} onChange={toAccountId => set({ toAccountId })} placeholder="Choose…"
              options={accOptions(a => a.id !== f.accountId && (!f.cardBill || a.type === 'credit_card'))} />
          </Field>
        )}

        {f.type !== 'refund' && (
          <Field group label={f.type === 'reallocation' ? 'From owner' : 'Whose money'}>
            <Chips wrap options={ownerOpts} value={f.ownerId} onChange={ownerId => set({ ownerId, ownerTouched: true, category: '' })} />
          </Field>
        )}

        {f.type === 'reallocation' && (
          <>
            <Field group label="To owner">
              <Chips wrap options={ownerOpts.filter(o => o.value !== f.ownerId)} value={f.toOwnerId} onChange={toOwnerId => set({ toOwnerId })} />
            </Field>
            <label class="check">
              <input type="checkbox" checked={f.isLoan} onChange={e => set({ isLoan: e.currentTarget.checked })} />
              Track as a loan (to be paid back)
            </label>
          </>
        )}

        <Field label="Date"><input class="input" type="date" value={f.date} onInput={e => set({ date: val(e) })} /></Field>

        {(f.type === 'expense' || f.type === 'income') && (
          <Field group label="Payment method">
            <Chips wrap options={paymentMethods.value.map(p => ({ value: p.name, label: p.name }))} value={f.paymentMethod} onChange={paymentMethod => set({ paymentMethod })} />
          </Field>
        )}

        {!(f.type === 'expense' || f.type === 'income') && (
          <Field label="Description"><input class="input" value={f.description} onInput={e => set({ description: val(e) })} /></Field>
        )}

        {f.type === 'expense' && (
          <Field group label="Receipt photo">
            {receipt.url ? (
              <div class="receipt">
                <a href={receipt.url} target="_blank" rel="noopener"><img src={receipt.url} alt="Receipt" /></a>
                <button type="button" class="btn small" onClick={() => setReceipt({ blob: null, url: null, changed: true })}>Remove photo</button>
              </div>
            ) : (
              <label class="btn">
                Add photo
                <input type="file" accept="image/*" capture="environment" hidden onChange={pickReceipt} />
              </label>
            )}
          </Field>
        )}

        {!original && (f.type === 'expense' || f.type === 'income' || f.type === 'transfer') && (
          <Field group label="Repeat" hint={repeat === 'none' ? undefined : 'Posts automatically on each date when you open the app. Manage in More → Recurring.'}>
            <Chips value={repeat} onChange={setRepeat} options={[
              { value: 'none', label: 'Once' }, { value: 'weekly', label: 'Weekly' },
              { value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' },
            ]} />
          </Field>
        )}
        {original?.recurringId && <p class="muted small">Posted by a recurring schedule. <a href="/recurring">Manage schedules</a></p>}

        <details class="more" open={!!(f.notes || f.reference)}>
          <summary>Notes & reference</summary>
          <Field label="Notes"><textarea class="input" rows={2} value={f.notes} onInput={e => set({ notes: val(e) })} /></Field>
          <Field label="Reference no." hint="UPI / bank reference. Must be unique.">
            <input class="input" value={f.reference} onInput={e => set({ reference: val(e) })} />
          </Field>
        </details>

        <button class="btn primary block" type="submit" disabled={busy}>{original ? 'Save changes' : 'Save'}</button>

        {original && (
          <div class="row-actions">
            {original.type === 'expense' && (
              <button type="button" class="btn" onClick={() => route(`/add?refundOf=${original.id}`)}>Add refund</button>
            )}
            <button type="button" class="btn danger" onClick={remove}>Delete</button>
          </div>
        )}
      </form>
    </div>
  );
}

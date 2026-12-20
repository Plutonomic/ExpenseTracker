import { describeRule } from '../db/recurrence';
import { changed, toast, useData, useRepo } from '../state';
import { formatINR, fromPaise, toPaise } from '../lib/money';
import { TXN_LABEL, longDate } from '../lib/format';
import { Card, Empty, Header } from '../ui/components';

export function RecurringPage() {
  const repo = useRepo();
  const list = useData(r => r.recurring.list());

  async function run(fn: () => Promise<unknown>, msg: string) {
    try { await fn(); await changed(); toast(msg); } catch (e) { toast((e as Error).message); }
  }

  return (
    <div class="page">
      <Header title="Recurring" back />
      <p class="muted pad small">Rent, salary, subscriptions. Due entries are added when you open the app. Create one from Add → Repeat.</p>
      {!list ? <p class="muted pad">Loading…</p> : !list.length ? (
        <Empty>No recurring entries yet. When adding an expense, income or transfer, choose Weekly, Monthly or Yearly under Repeat.</Empty>
      ) : list.map(r => (
        <Card class={`rec${r.active ? '' : ' paused'}`} key={r.id}>
          <div class="rec-head">
            <strong>{r.name}</strong>
            <span class="money">{formatINR(r.template.amount)}</span>
          </div>
          <div class="muted small">
            {TXN_LABEL[r.template.type]} · {describeRule(r.rule)} · posted {r.posted}×
          </div>
          <div class="small">
            {!r.active ? 'Paused' : r.nextDate ? `Next: ${longDate(r.nextDate)}` : 'Finished'}
          </div>
          <div class="row-actions">
            <button class="btn small" onClick={() => run(() => repo.recurring.update(r.id, { active: !r.active }), r.active ? 'Paused' : 'Resumed')}>
              {r.active ? 'Pause' : 'Resume'}
            </button>
            <button class="btn small" onClick={() => {
              const v = prompt('New amount for future entries (₹)', String(fromPaise(r.template.amount)));
              if (v === null) return;
              const amount = toPaise(v);
              if (!(amount > 0)) { toast('Enter an amount'); return; }
              run(() => repo.recurring.update(r.id, { template: { ...r.template, amount } }), 'Amount updated');
            }}>Change amount</button>
            <button class="btn small danger" onClick={() => {
              if (confirm(`Delete "${r.name}"? Entries already added stay.`)) run(() => repo.recurring.remove(r.id), 'Deleted');
            }}>Delete</button>
          </div>
        </Card>
      ))}
    </div>
  );
}

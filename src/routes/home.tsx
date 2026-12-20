import { OWNER } from '../db';
import { accounts, owners, useData } from '../state';
import { monthEnd, monthStart, todayISO } from '../lib/format';
import { Card, Header, Money } from '../ui/components';
import { TxnList } from '../ui/txn-list';

/** Money Overview: accounts, ownership and this month's numbers. */
export function Home() {
  const today = todayISO();
  const range = { from: monthStart(today), to: monthEnd(today) };
  const bal = useData(r => r.reports.balances());
  const mine = useData(r => r.reports.summary({ ...range, ownerId: OWNER.me }), [range.from]);
  const bizToday = useData(r => r.reports.summary({ from: today, to: today, ownerId: OWNER.business }), [today]);
  const loans = useData(r => r.reports.loans());
  const recent = useData(r => r.txns.list({ from: monthStart(today) }).then(l => l.slice(0, 5)), [today]);
  const budgetAlerts = useData(r => r.reports.budgetStatus(OWNER.me, today.slice(0, 7)).then(b => ({
    over: b.rows.filter(x => x.status === 'over').length, near: b.rows.filter(x => x.status === 'near').length,
  })), [today]);
  const backup = useData(async r => {
    const [count, s] = await Promise.all([r.txns.count(), r.settings.get()]);
    const days = s.lastBackupAt ? Math.floor((Date.now() - s.lastBackupAt) / 86_400_000) : null;
    return { show: count > 0 && (days === null || days >= 7), days };
  });

  const active = accounts.value.filter(a => a.status === 'active');
  const sumType = (types: string[]) =>
    active.filter(a => types.includes(a.type)).reduce((s, a) => s + (bal?.byAccount[a.id]?.balance ?? 0), 0);
  const bank = sumType(['savings', 'current']);
  const cash = sumType(['cash']);
  const wallet = sumType(['wallet', 'other']);
  const cardOut = -sumType(['credit_card']);
  const monthName = new Date().toLocaleString('en-IN', { month: 'long' });
  const ownerName = (id: string) => owners.value.find(o => o.id === id)?.name ?? '?';

  return (
    <div class="page">
      <Header title="Money Overview" />

      {backup?.show && (
        <a class="note" href="/export">
          Your data lives only on this phone. {backup.days === null ? 'No backup yet.' : `Last backup ${backup.days} days ago.`}{' '}
          <b>Export an All-time Excel backup →</b>
        </a>
      )}

      <Card class="hero">
        <span class="muted small">Net worth (all owners)</span>
        <Money value={bank + cash + wallet - cardOut} class="big" />
        <div class="stats four">
          <div><span class="muted small">Bank</span><Money value={bank} /></div>
          <div><span class="muted small">Cash</span><Money value={cash} /></div>
          {wallet !== 0 && <div><span class="muted small">Wallets</span><Money value={wallet} /></div>}
          <div><span class="muted small">Card due</span><Money value={cardOut} class={cardOut > 0 ? 'neg' : ''} /></div>
        </div>
      </Card>

      <div class="shortcuts">
        <a class="btn" href="/insights"><span aria-hidden="true">▥</span>Insights</a>
        <a class="btn" href="/budgets"><span aria-hidden="true">◔</span>Budgets</a>
        <a class="btn" href="/business"><span aria-hidden="true">⌂</span>Business</a>
      </div>

      {budgetAlerts && (budgetAlerts.over > 0 || budgetAlerts.near > 0) && (
        <a class="note" href="/budgets">
          {budgetAlerts.over > 0 && <>✕ {budgetAlerts.over} over budget </>}
          {budgetAlerts.near > 0 && <>! {budgetAlerts.near} near the limit </>}
          this month →
        </a>
      )}

      <h3 class="day">Accounts</h3>
      <div class="card list">
        {active.map(a => {
          const b = bal?.byAccount[a.id]?.balance ?? 0;
          return (
            <a class="txn" href={`/account/${a.id}`}>
              <span class="txn-main"><span class="txn-title">{a.name}</span></span>
              {a.type === 'credit_card' ? <Money value={-b} class={b < 0 ? 'neg' : ''} /> : <Money value={b} />}
            </a>
          );
        })}
      </div>

      <h3 class="day">Whose money</h3>
      <div class="card list">
        {owners.value.filter(o => !o.archived).map(o => (
          <a class="txn" href={`/txns?owner=${o.id}`}>
            <span class="txn-dot" style={{ background: o.color }} />
            <span class="txn-main"><span class="txn-title">{o.name}</span></span>
            <Money value={bal?.byOwner[o.id] ?? 0} />
          </a>
        ))}
      </div>
      {loans?.map(l => (
        <p class="note">{ownerName(l.to)} owes {ownerName(l.from)} <Money value={l.amount} /></p>
      ))}

      <h3 class="day">My {monthName}</h3>
      <Card>
        <div class="stats">
          <div><span class="muted small">Income</span><Money value={mine?.income ?? 0} class="pos" /></div>
          <div><span class="muted small">Spent</span><Money value={mine?.expense ?? 0} /></div>
          <div><span class="muted small">Saved</span><Money value={mine?.net ?? 0} signed /></div>
        </div>
      </Card>

      {bizToday && (bizToday.income || bizToday.expense) ? (
        <>
          <h3 class="day">Business today</h3>
          <Card>
            <div class="stats">
              <div><span class="muted small">Takings</span><Money value={bizToday.income} class="pos" /></div>
              <div><span class="muted small">Expenses</span><Money value={bizToday.expense} /></div>
              <div><span class="muted small">Profit</span><Money value={bizToday.net} signed /></div>
            </div>
          </Card>
        </>
      ) : null}

      <h3 class="day">Recent</h3>
      <TxnList items={recent} empty="Nothing this month yet. Tap + to add your first entry." />
    </div>
  );
}

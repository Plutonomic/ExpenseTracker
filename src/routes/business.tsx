import { useState } from 'preact/hooks';
import { OWNER } from '../db';
import { accounts, owners, useData } from '../state';
import { addDaysISO, dayLabel, monthLabel, monthShortLabel, todayISO } from '../lib/format';
import { Card, Header, Money } from '../ui/components';
import { BarChart } from '../ui/charts';

const S1 = 'var(--series-1)', S2 = 'var(--series-2)';
const DAYS = 14;
const isCash = (method: string) => method.toLowerCase() === 'cash';

/** Mother's business at a glance: takings, cash in hand, money in the bank, profit. */
export function Business() {
  const businessOwners = owners.value.filter(o => o.kind === 'business' && !o.archived);
  const [ownerId, setOwnerId] = useState<string>(businessOwners[0]?.id ?? OWNER.business);
  const owner = owners.value.find(o => o.id === ownerId);
  const today = todayISO();
  const month = today.slice(0, 7);
  const from = addDaysISO(today, -(DAYS - 1));

  const bal = useData(r => r.reports.balances());
  const todayS = useData(r => r.reports.summary({ from: today, to: today, ownerId }), [ownerId, today]);
  const monthS = useData(r => r.reports.summary({ from: `${month}-01`, to: `${month}-31`, ownerId }), [ownerId, month]);
  const daily = useData(r => r.reports.daily({ from, to: today, ownerId }), [ownerId, from]);
  const months = useData(r => r.reports.lastMonths(6, month, ownerId), [ownerId, month]);

  // Where the business's money sits.
  let cashInHand = 0, inBank = 0;
  for (const a of accounts.value) {
    const share = bal?.byAccount[a.id]?.byOwner[ownerId] ?? 0;
    if (a.type === 'cash') cashInHand += share; else if (a.type !== 'credit_card') inBank += share;
  }
  const bizCash = accounts.value.find(a => a.type === 'cash' && a.defaultOwnerId === ownerId && a.status === 'active');
  const bank = accounts.value.find(a => a.name === 'IOB Savings' && a.status === 'active')
    ?? accounts.value.find(a => (a.type === 'savings' || a.type === 'current') && a.status === 'active');

  // Last 14 days, oldest first, with empty days filled.
  const days = Array.from({ length: DAYS }, (_, i) => addDaysISO(from, i));
  const byDay = new Map((daily ?? []).map(d => [d.date, d]));
  const cashVals = days.map(d => Object.entries(byDay.get(d)?.incomeByMethod ?? {}).filter(([m]) => isCash(m)).reduce((s, [, v]) => s + v, 0));
  const digitalVals = days.map(d => Object.entries(byDay.get(d)?.incomeByMethod ?? {}).filter(([m]) => !isCash(m)).reduce((s, [, v]) => s + v, 0));

  const add = (q: string) => `/add?owner=${ownerId}&${q}`;

  return (
    <div class="page">
      <Header title={owner?.name ?? 'Business'} back />
      {businessOwners.length > 1 && (
        <select class="input" value={ownerId} onChange={e => setOwnerId(e.currentTarget.value)}>
          {businessOwners.map(o => <option value={o.id}>{o.name}</option>)}
        </select>
      )}

      <Card class="hero">
        <span class="muted small">Today's takings</span>
        <Money value={todayS?.income ?? 0} class="big pos" />
        <div class="stats">
          <div><span class="muted small">Expenses today</span><Money value={todayS?.expense ?? 0} /></div>
          <div><span class="muted small">Profit today</span><Money value={todayS?.net ?? 0} signed /></div>
        </div>
      </Card>

      <div class="quick-grid">
        <a class="btn" href={add(`type=income&method=Cash${bizCash ? `&account=${bizCash.id}` : ''}`)}>+ Cash sale</a>
        <a class="btn" href={add(`type=income&method=UPI${bank ? `&account=${bank.id}` : ''}`)}>+ GPay sale</a>
        <a class="btn" href={add(`type=expense${bizCash ? `&account=${bizCash.id}` : ''}`)}>+ Expense</a>
        <a class="btn" href={add(`type=transfer${bizCash ? `&account=${bizCash.id}` : ''}${bank ? `&to=${bank.id}` : ''}`)}>Deposit cash</a>
      </div>

      <Card>
        <div class="stats">
          <div><span class="muted small">Cash in hand</span><Money value={cashInHand} /></div>
          <div><span class="muted small">In bank accounts</span><Money value={inBank} /></div>
          <div><span class="muted small">Total</span><Money value={cashInHand + inBank} /></div>
        </div>
      </Card>

      <h3 class="day">Takings · last {DAYS} days</h3>
      <Card>
        {daily && (
          <BarChart
            stacked
            caption={`Daily takings, cash and digital, last ${DAYS} days`}
            labels={days.map(d => String(Number(d.slice(8))))}
            fullLabels={days.map(dayLabel)}
            series={[
              { name: 'Cash', color: S1, values: cashVals },
              { name: 'GPay / digital', color: S2, values: digitalVals },
            ]}
          />
        )}
      </Card>

      <h3 class="day">{monthLabel(month)}</h3>
      <Card>
        <div class="stats">
          <div><span class="muted small">Takings</span><Money value={monthS?.income ?? 0} class="pos" /></div>
          <div><span class="muted small">Expenses</span><Money value={monthS?.expense ?? 0} /></div>
          <div><span class="muted small">Profit</span><Money value={monthS?.net ?? 0} signed /></div>
        </div>
      </Card>

      <h3 class="day">Profit · last 6 months</h3>
      <Card>
        {months && (
          <BarChart
            caption="Business takings and expenses per month"
            labels={months.map(m => monthShortLabel(m.month))}
            fullLabels={months.map(m => monthLabel(m.month))}
            series={[
              { name: 'Takings', color: S1, values: months.map(m => m.income) },
              { name: 'Expenses', color: S2, values: months.map(m => m.expense) },
            ]}
            readoutExtra={{ name: 'Profit', values: months.map(m => m.net) }}
          />
        )}
      </Card>
      <a class="btn block" href={`/txns?owner=${ownerId}`}>All business entries</a>
    </div>
  );
}

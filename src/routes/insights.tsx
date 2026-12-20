import { useState } from 'preact/hooks';
import { OWNER } from '../db';
import { useData } from '../state';
import { monthLabel, monthShortLabel, todayISO } from '../lib/format';
import { Card, Header, Money } from '../ui/components';
import { BarChart, RankBars, SplitChart } from '../ui/charts';
import { MonthNav, OwnerChips } from '../ui/month-nav';

const S1 = 'var(--series-1)', S2 = 'var(--series-2)', S3 = 'var(--series-3)';
const TOP = 8;

export function Insights() {
  const [ownerId, setOwnerId] = useState<string>(OWNER.me);
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const range = { from: `${month}-01`, to: `${month}-31`, ownerId };

  const trend = useData(r => r.reports.lastMonths(12, month, ownerId), [ownerId, month]);
  const summary = useData(r => r.reports.summary(range), [ownerId, month]);
  const split = useData(r => r.reports.typeSplit(range), [ownerId, month]);

  const cats = Object.entries(summary?.byCategory ?? {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const top = cats.slice(0, TOP).map(([label, value]) => ({ label, value }));
  const rest = cats.slice(TOP).reduce((s, [, v]) => s + v, 0);
  if (rest > 0) top.push({ label: 'Other', value: rest });
  const savingsRate = summary?.income ? Math.round((summary.net / summary.income) * 100) : null;

  return (
    <div class="page">
      <Header title="Insights" back />
      <OwnerChips value={ownerId} onChange={setOwnerId} />
      <MonthNav month={month} onChange={setMonth} />

      <Card>
        <div class="stats">
          <div><span class="muted small">Income</span><Money value={summary?.income ?? 0} class="pos" /></div>
          <div><span class="muted small">Spent</span><Money value={summary?.expense ?? 0} /></div>
          <div><span class="muted small">Saved</span><Money value={summary?.net ?? 0} signed /></div>
          <div><span class="muted small">Savings rate</span><span class="money">{savingsRate === null ? '-' : `${savingsRate}%`}</span></div>
        </div>
      </Card>

      <h3 class="day">Last 12 months</h3>
      <Card>
        {trend && (
          <BarChart
            caption="Income and spending per month"
            labels={trend.map(m => monthShortLabel(m.month))}
            fullLabels={trend.map(m => monthLabel(m.month))}
            series={[
              { name: 'Income', color: S1, values: trend.map(m => m.income) },
              { name: 'Spent', color: S2, values: trend.map(m => m.expense) },
            ]}
            readoutExtra={{ name: 'Saved', values: trend.map(m => m.net) }}
          />
        )}
      </Card>

      <h3 class="day">Where it went · {monthLabel(month)}</h3>
      <Card>
        <RankBars items={top} total={summary?.expense ?? 0}
          href={label => (label === 'Other' ? '/txns' : `/txns?category=${encodeURIComponent(label)}&owner=${ownerId}`)} />
      </Card>

      <h3 class="day">Needs vs wants</h3>
      <Card>
        {split && (
          <SplitChart parts={[
            { label: 'Essential', value: split.Essential, color: S1 },
            { label: 'Non-essential', value: split['Non-Essential'], color: S2 },
            { label: 'Investment', value: split.Investment, color: S3 },
          ]} />
        )}
      </Card>
      <a class="btn block" href="/budgets">Budgets</a>
    </div>
  );
}

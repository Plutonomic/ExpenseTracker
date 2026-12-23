import { useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { OWNER } from '../db';
import { categories, changed, toast, useData, useRepo } from '../state';
import { budgetLevel } from '../db';
import { formatINR, fromPaise, toPaise } from '../lib/money';
import { monthEnd, monthLabel, monthStart, todayISO } from '../lib/format';
import { Card, Empty, Header } from '../ui/components';
import { BudgetBar } from '../ui/charts';
import { MonthNav, OwnerChips } from '../ui/month-nav';

export function Budgets() {
  const repo = useRepo();
  const [ownerId, setOwnerId] = useState<string>(OWNER.me);
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const report = useData(r => r.reports.budgetStatus(ownerId, month), [ownerId, month]);
  const near = useData(r => r.settings.get().then(s => s.nearLimitPct));
  const { route } = useLocation();
  /** Open the entries behind a budget: that category, owner and month. */
  const openRecords = (category: string) => route(`/txns?${new URLSearchParams({
    category, owner: ownerId, from: monthStart(month), to: monthEnd(month), title: `${category} · ${monthLabel(month)}`,
  })}`);

  async function edit(category: string, current = 0) {
    const known = categories.value.find(c => c.name.toLowerCase() === category.toLowerCase());
    if (!known) return toast(`No category named "${category}". Add it in More → Categories first.`);
    category = known.name;
    const v = prompt(`Monthly budget for ${category} (0 removes it)`, current ? String(fromPaise(current)) : '');
    if (v === null) return;
    const p = toPaise(v || '0');
    if (Number.isNaN(p) || p < 0) return toast('Enter an amount');
    await repo.budgets.set(ownerId, category, p);
    await changed();
    toast(p ? 'Budget saved' : 'Budget removed');
  }

  const total = report?.total;
  return (
    <div class="page">
      <Header title="Budgets" back />
      <OwnerChips value={ownerId} onChange={setOwnerId} />
      <MonthNav month={month} onChange={setMonth} />
      <p class="muted small pad">The same monthly budget applies every month. "Near limit" starts at {Math.round((near ?? 0.8) * 100)}% (change it in Settings).</p>

      {total && total.budget > 0 && (
        <Card>
          <b>All budgets</b>
          <BudgetBar spent={total.spent} budget={total.budget} status={budgetLevel(total.spent / total.budget, near ?? 0.8)} />
        </Card>
      )}

      {report && !report.rows.length && <Empty>No budgets yet. Set one below from a category you spend on, or from More → Categories.</Empty>}
      {report?.rows.map(r => (
        <Card onClick={() => openRecords(r.category)}>
          <div class="row-between"><b>{r.category} <span class="muted small">›</span></b><button class="btn small" onClick={e => { e.stopPropagation(); edit(r.category, r.budget); }}>Edit</button></div>
          <BudgetBar spent={r.spent} budget={r.budget} status={r.status}>
            <span class="muted small">{r.remaining >= 0 ? `${formatINR(r.remaining)} left` : `${formatINR(-r.remaining)} over`}</span>
          </BudgetBar>
        </Card>
      ))}

      {report && report.unbudgeted.length > 0 && (
        <>
          <h3 class="day">Spending without a budget</h3>
          <div class="card list">
            {report.unbudgeted.map(u => (
              <div class="txn">
                <span class="txn-main tappable" role="link" onClick={() => openRecords(u.category)}><span class="txn-title">{u.category}</span><span class="txn-sub">{formatINR(u.spent)} this month</span></span>
                <button class="btn small" onClick={() => edit(u.category)}>Set budget</button>
              </div>
            ))}
          </div>
        </>
      )}
      <button class="btn block" onClick={() => {
        const c = prompt('Category name for the new budget');
        if (c) edit(c.trim());
      }}>Add a budget for another category</button>
    </div>
  );
}

import { monthLabel, shiftMonth, todayISO } from '../lib/format';
import { Chips } from './components';
import { activeOwners } from '../state';

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const current = todayISO().slice(0, 7);
  return (
    <div class="month-nav">
      <button class="icon-btn" aria-label="Previous month" onClick={() => onChange(shiftMonth(month, -1))}>‹</button>
      <b>{monthLabel(month)}</b>
      <button class="icon-btn" aria-label="Next month" disabled={month >= current} onClick={() => onChange(shiftMonth(month, 1))}>›</button>
    </div>
  );
}

export function OwnerChips({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return <Chips value={value} onChange={onChange} options={activeOwners().map(o => ({ value: o.id, label: o.name }))} />;
}

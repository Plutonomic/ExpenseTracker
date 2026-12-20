import type { Settings } from '../db';
import { changed, toast, useData, useRepo } from '../state';
import { fromPaise, toPaise } from '../lib/money';
import { scheduleCardReminders } from '../lib/alerts';
import { Card, Field, Header } from '../ui/components';

export function SettingsPage() {
  const repo = useRepo();
  const s = useData(r => r.settings.get());
  if (!s) return <><Header title="Settings" back /><p class="muted pad">Loading…</p></>;

  async function save<K extends keyof Settings>(key: K, value: Settings[K]) {
    await repo.settings.set(key, value);
    await changed();
    toast('Saved');
  }

  return (
    <div class="page">
      <Header title="Settings" back />
      <Card class="form">
        <Field label="Near-limit warning at (% of budget)" hint="Budgets turn amber and alert you from this point">
          <input class="input" type="number" min={50} max={100} value={Math.round(s.nearLimitPct * 100)}
            onChange={e => {
              const v = Number(e.currentTarget.value);
              if (v >= 50 && v <= 100) save('nearLimitPct', v / 100); else toast('Use 50–100');
            }} />
        </Field>
        <Field label="High-value expense (₹)" hint="Entries above this are highlighted">
          <input class="input" inputMode="decimal" value={String(fromPaise(s.highValueThreshold))}
            onChange={e => {
              const p = toPaise(e.currentTarget.value);
              if (p > 0) save('highValueThreshold', p); else toast('Enter an amount');
            }} />
        </Field>
        <label class="check">
          <input type="checkbox" checked={s.cardReminders} onChange={async e => {
            await save('cardReminders', e.currentTarget.checked);
            await scheduleCardReminders(repo).catch(() => 0);
          }} />
          Remind me 3 days before a credit card bill is due
        </label>
        <button class="btn" onClick={async () => { await save('budgetAlerts', []); }}>Reset budget alerts for this month</button>
      </Card>
    </div>
  );
}

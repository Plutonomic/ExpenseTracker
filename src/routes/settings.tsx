import type { Settings } from '../db';
import { changed, toast, useData, useRepo } from '../state';
import { fromPaise, toPaise } from '../lib/money';
import { scheduleCardReminders } from '../lib/alerts';
import { Card, Field, Header } from '../ui/components';
import { biometricAvailable, setPin } from '../lib/lock';
import { backupNow, scheduleDailyReminder } from '../lib/backup';
import { useEffect, useState } from 'preact/hooks';
import { APP_VERSION, fetchUpdate, openDownload } from '../lib/update';
import { updateAvailable } from '../state';

export function SettingsPage() {
  const repo = useRepo();
  const s = useData(r => r.settings.get());
  const [bioOk, setBioOk] = useState(false);
  const [checking, setChecking] = useState(false);
  useEffect(() => { biometricAvailable().then(setBioOk); }, []);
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

      <h2 class="section">Security</h2>
      <Card class="form">
        <p class="muted small">The lock hides the app from someone holding your unlocked phone. It does not encrypt your data.</p>
        {s.pinHash ? (
          <>
            <button class="btn" onClick={async () => {
              const pin = prompt('New PIN (4–6 digits)');
              if (pin === null) return;
              try { await setPin(repo, pin.trim()); await changed(); toast('PIN changed'); } catch (e) { toast((e as Error).message); }
            }}>Change PIN</button>
            <button class="btn danger" onClick={async () => {
              if (!confirm('Turn off the app lock?')) return;
              await setPin(repo, null); await changed(); toast('Lock turned off');
            }}>Turn off lock</button>
            {bioOk && (
              <label class="check">
                <input type="checkbox" checked={s.biometricUnlock} onChange={e => save('biometricUnlock', e.currentTarget.checked)} />
                Unlock with fingerprint
              </label>
            )}
          </>
        ) : (
          <button class="btn" onClick={async () => {
            const pin = prompt('Choose a PIN (4–6 digits)');
            if (pin === null) return;
            const again = prompt('Enter the PIN again');
            if (again?.trim() !== pin.trim()) { toast('PINs did not match'); return; }
            try { await setPin(repo, pin.trim()); await changed(); toast('Lock on. You will need the PIN after 1 minute away.'); } catch (e) { toast((e as Error).message); }
          }}>Set up PIN lock</button>
        )}
      </Card>

      <h2 class="section">Reminders & backup</h2>
      <Card class="form">
        <Field label="Daily reminder" hint="A notification to log the day's spending. Leave empty for none.">
          <input class="input" type="time" value={s.dailyReminderTime ?? ''} onChange={async e => {
            const t = e.currentTarget.value || null;
            await repo.settings.set('dailyReminderTime', t);
            const ok = await scheduleDailyReminder(t).catch(() => false);
            await changed();
            toast(t ? (ok ? `Reminder set for ${t}` : 'Saved. Notifications work in the Android app only, and need permission.') : 'Reminder off');
          }} />
        </Field>
        <label class="check">
          <input type="checkbox" checked={s.autoBackup} onChange={e => save('autoBackup', e.currentTarget.checked)} />
          Weekly backup to Documents/ExpenseTracker/Backups (keeps the last 5)
        </label>
        <p class="muted small">Last backup: {s.lastBackupAt ? new Date(s.lastBackupAt).toLocaleString() : 'never'}</p>
        <button class="btn" onClick={async () => {
          try { toast(`Saved to ${await backupNow(repo)}`); await changed(); }
          catch (e) { toast(`Backup failed: ${(e as Error).message}`); }
        }}>Back up now</button>
      </Card>

      <h2 class="section">App updates</h2>
      <Card class="form">
        <p class="small">You have version <strong>{APP_VERSION}</strong></p>
        <Field label="Check for updates automatically" hint="Checks when you open the app. Only asks GitHub for the latest version number; none of your data is sent.">
          <select class="input" value={s.updateCheck} onChange={e => save('updateCheck', e.currentTarget.value as Settings['updateCheck'])}>
            <option value="daily">Every day</option>
            <option value="weekly">Every week</option>
            <option value="off">Never</option>
          </select>
        </Field>
        <p class="muted small">Last checked: {s.lastUpdateCheck ? new Date(s.lastUpdateCheck).toLocaleString() : 'never'}</p>
        <button class="btn" disabled={checking} onClick={async () => {
          setChecking(true);
          try {
            const info = await fetchUpdate();
            await repo.settings.set('lastUpdateCheck', Date.now());
            await changed();
            updateAvailable.value = info;
            if (!info) toast('You have the latest version');
            else if (confirm(`Version ${info.version} is available.${info.notes ? '\n\n' + info.notes.slice(0, 400) : ''}\n\nDownload now?`)) openDownload(info.apkUrl);
          } catch (e) { toast(`Could not check: ${(e as Error).message}`); }
          finally { setChecking(false); }
        }}>{checking ? 'Checking…' : 'Check for updates now'}</button>
      </Card>
    </div>
  );
}

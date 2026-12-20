import type { Repo } from '../db/repo';
import type { BudgetLevel } from '../db/repo';
import { formatINR } from './money';

export interface BudgetAlert { key: string; level: Exclude<BudgetLevel, 'within'>; title: string; body: string }

/**
 * After an expense is saved: has its category just reached the near-limit or
 * gone over budget this month? Each (owner, category, month, level) alerts once.
 */
export async function checkBudgetAlert(repo: Repo, ownerId: string, category: string, date: string): Promise<BudgetAlert | null> {
  const month = date.slice(0, 7);
  const report = await repo.reports.budgetStatus(ownerId, month);
  const row = report.rows.find(r => r.category === category);
  if (!row || row.status === 'within') return null;
  const key = `${ownerId}|${category}|${month}|${row.status}`;
  const s = await repo.settings.get();
  if (s.budgetAlerts.includes(key)) return null;
  // Keep the list small: only the current and previous months matter.
  const keep = s.budgetAlerts.filter(k => k.split('|')[2] >= prevMonth(month));
  await repo.settings.set('budgetAlerts', [...keep, key]);
  const pct = Math.round(row.pct * 100);
  return row.status === 'over'
    ? { key, level: 'over', title: `Over budget: ${category}`, body: `${formatINR(row.spent)} of ${formatINR(row.budget)} (${pct}%) spent in ${month}.` }
    : { key, level: 'near', title: `Near budget: ${category}`, body: `${pct}% used: ${formatINR(row.remaining)} left for ${month}.` };
}

function prevMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ------------------------------------------------------------ native notifications

import { Capacitor } from '@capacitor/core';

async function plugin() {
  if (!Capacitor.isNativePlatform()) return null;
  const { LocalNotifications } = await import('@capacitor/local-notifications');
  const perm = await LocalNotifications.checkPermissions();
  if (perm.display !== 'granted' && (await LocalNotifications.requestPermissions()).display !== 'granted') return null;
  return LocalNotifications;
}

/** Show a notification now (Android) or return false so the caller can toast instead. */
export async function notifyNow(title: string, body: string): Promise<boolean> {
  try {
    const ln = await plugin();
    if (!ln) return false;
    await ln.schedule({ notifications: [{ id: Math.floor(Math.random() * 1e9), title, body }] });
    return true;
  } catch {
    return false;
  }
}

const CARD_BASE_ID = 7_000_000;

/** (Re)schedule a reminder 3 days before each card's due date when an amount is due. */
export async function scheduleCardReminders(repo: Repo): Promise<number> {
  const ln = await plugin().catch(() => null);
  if (!ln) return 0;
  const pending = await ln.getPending();
  const ours = pending.notifications.filter(n => n.id >= CARD_BASE_ID && n.id < CARD_BASE_ID + 1000);
  if (ours.length) await ln.cancel({ notifications: ours.map(n => ({ id: n.id })) });
  if (!(await repo.settings.get()).cardReminders) return 0;

  const cards = (await repo.accounts.list()).filter(a => a.type === 'credit_card');
  const toSchedule = [];
  for (const [i, c] of cards.entries()) {
    const st = await repo.accounts.cardStatus(c.id);
    if (st.dueAmount <= 0) continue;
    const [y, m, d] = st.dueDate.split('-').map(Number);
    const at = new Date(y, m - 1, d - 3, 9, 0);
    if (at.getTime() <= Date.now()) continue;
    toSchedule.push({
      id: CARD_BASE_ID + i, title: `${c.name} bill due ${st.dueDate}`,
      body: `${formatINR(st.dueAmount)} still due. Pay it to avoid interest.`, schedule: { at },
    });
  }
  if (toSchedule.length) await ln.schedule({ notifications: toSchedule });
  return toSchedule.length;
}

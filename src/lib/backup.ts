import { Capacitor } from '@capacitor/core';
import type { Repo } from '../db/repo';
import { todayISO } from './format';

const DIR = 'ExpenseTracker/Backups';
const KEEP = 5;
const WEEK = 7 * 86_400_000;

/**
 * Weekly automatic backup (Android only): an all-time Excel export saved to
 * Documents/ExpenseTracker/Backups, keeping the newest 5. Runs on app start.
 */
export async function autoBackupIfDue(repo: Repo): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  const s = await repo.settings.get();
  if (!s.autoBackup) return null;
  if (s.lastBackupAt && Date.now() - s.lastBackupAt < WEEK) return null;
  if (!(await repo.txns.count())) return null;
  return backupNow(repo);
}

export async function backupNow(repo: Repo): Promise<string> {
  const [{ buildSheets, toXlsx }, { Filesystem, Directory }] = await Promise.all([
    import('../excel/export'), import('@capacitor/filesystem'),
  ]);
  const blob = await toXlsx(await buildSheets(repo));
  const data = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  const name = `ExpenseTracker_backup_${todayISO()}.xlsx`;
  let directory = Directory.Documents;
  try {
    await Filesystem.writeFile({ path: `${DIR}/${name}`, data, directory, recursive: true });
  } catch {
    directory = Directory.Data; // public Documents not writable on this device
    await Filesystem.writeFile({ path: `${DIR}/${name}`, data, directory, recursive: true });
  }
  // Keep only the newest backups.
  try {
    const { files } = await Filesystem.readdir({ path: DIR, directory });
    const old = files.map(f => f.name).filter(n => n.startsWith('ExpenseTracker_backup_')).sort().reverse().slice(KEEP);
    for (const n of old) await Filesystem.deleteFile({ path: `${DIR}/${n}`, directory });
  } catch { /* listing not permitted: leave files */ }
  await repo.settings.set('lastBackupAt', Date.now());
  return directory === Directory.Documents ? `Documents/${DIR}/${name}` : `app storage/${name}`;
}

// ------------------------------------------------------------ daily reminder

const DAILY_ID = 7_100_000;

/** Schedule (or cancel) the daily "log your spending" notification. */
export async function scheduleDailyReminder(time: string | null): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  const { LocalNotifications } = await import('@capacitor/local-notifications');
  await LocalNotifications.cancel({ notifications: [{ id: DAILY_ID }] }).catch(() => {});
  if (!time) return true;
  const perm = await LocalNotifications.requestPermissions();
  if (perm.display !== 'granted') return false;
  const [hour, minute] = time.split(':').map(Number);
  await LocalNotifications.schedule({
    notifications: [{
      id: DAILY_ID, title: 'Log today\'s spending', body: 'Takes 10 seconds. Keep your balances accurate.',
      schedule: { on: { hour, minute }, allowWhileIdle: true },
    }],
  });
  return true;
}

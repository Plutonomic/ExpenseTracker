/**
 * Daily backup that survives an uninstall.
 *
 * Every day the app writes a full snapshot (all data except receipt photos) to
 * its private storage: files/backup/snapshot.json. Android Auto Backup is
 * configured to include only that folder (android/app/src/main/res/xml), so
 * Android copies it to the user's Google Drive about once a day (when the phone
 * is idle, charging and on Wi-Fi, if Google backup is on). After a reinstall
 * Android puts the file back before the app's first launch, and the app offers
 * to restore it.
 *
 * Manual route as well: share the snapshot to Google Drive (or anywhere), and
 * restore from such a file in Settings.
 */
import { Capacitor } from '@capacitor/core';
import type { Repo, Snapshot } from '../db/repo';
import { parseSnapshot } from '../db/repo';
import { todayISO } from './format';

const DIR = 'backup';
const FILE = `${DIR}/snapshot.json`;
const PREV = `${DIR}/snapshot-prev.json`;
const DAY = 20 * 3_600_000; // "daily", with slack so a morning habit doesn't skip a day
const DECLINED = 'et-restore-declined';

const fs = () => import('@capacitor/filesystem');

export interface FoundBackup { createdAt: number; txns: number; snapshot: Snapshot }

async function readFile(path: string): Promise<Snapshot | null> {
  const { Filesystem, Directory, Encoding } = await fs();
  try {
    const { data } = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
    return parseSnapshot(String(data));
  } catch {
    return null; // missing or unreadable
  }
}

/** Time of the last daily snapshot on this phone, or null. */
export async function lastSnapshotAt(): Promise<number | null> {
  if (!Capacitor.isNativePlatform()) return null;
  return (await readFile(FILE))?.createdAt ?? null;
}

/**
 * On a fresh install (no entries yet) with a backup restored by Android, return
 * it so the app can offer to restore. Asked once per install.
 */
export async function findRestorableBackup(repo: Repo): Promise<FoundBackup | null> {
  if (!Capacitor.isNativePlatform()) return null;
  if (localStorage.getItem(DECLINED)) return null;
  if ((await repo.txns.count()) > 0) return null;
  const snap = (await readFile(FILE)) ?? (await readFile(PREV));
  if (!snap || !snap.data.transactions.length) return null;
  return { createdAt: snap.createdAt, txns: snap.data.transactions.length, snapshot: snap };
}

export const declineRestore = () => localStorage.setItem(DECLINED, String(Date.now()));

/**
 * Write the snapshot if a day has passed, or right away when `dataChanged`
 * (the app is going to the background after edits). Returns true if written.
 */
export async function snapshotIfDue(repo: Repo, dataChanged = false): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  const s = await repo.settings.get();
  if (!s.dailySnapshot) return false;
  const existing = await readFile(FILE);
  if (!dataChanged && existing && Date.now() - existing.createdAt < DAY) return false;
  const snap = await repo.snapshot();
  // Never replace a backup that has entries with an empty one: that is exactly
  // the state of a reinstalled app before the user has chosen to restore.
  if (existing && existing.data.transactions.length > 0 && snap.data.transactions.length === 0) return false;

  const { Filesystem, Directory, Encoding } = await fs();
  if (existing) {
    await Filesystem.writeFile({ path: PREV, data: JSON.stringify(existing), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
  }
  await Filesystem.writeFile({ path: FILE, data: JSON.stringify(snap), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
  return true;
}

/** Save a backup file and open the share sheet (choose Google Drive to keep it there). */
export async function shareBackup(repo: Repo): Promise<'shared' | 'downloaded'> {
  const snap = await repo.snapshot();
  const name = `ExpenseTracker-backup-${todayISO()}.json`;
  const json = JSON.stringify(snap);
  if (!Capacitor.isNativePlatform()) {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return 'downloaded';
  }
  const { Filesystem, Directory, Encoding } = await fs();
  const { uri } = await Filesystem.writeFile({ path: name, data: json, directory: Directory.Cache, encoding: Encoding.UTF8 });
  const { Share } = await import('@capacitor/share');
  await Share.share({ title: 'Expense Tracker backup', files: [uri], dialogTitle: 'Save backup to Google Drive' });
  return 'shared';
}

/** Restore from a backup file the user picked. */
export async function restoreFromFile(repo: Repo, file: File): Promise<number> {
  const snap = parseSnapshot(await file.text());
  const { txns } = await repo.restoreSnapshot(snap);
  return txns;
}

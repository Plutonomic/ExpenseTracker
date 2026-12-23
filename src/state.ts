import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { getRepo, type Repo } from './db';
import { scheduleCardReminders } from './lib/alerts';
import type { Account, Category, ListItem, Owner } from './db';
import { applyTheme } from './lib/theme';

/** Reference data used across screens. Reloaded after any change. */
export const owners = signal<Owner[]>([]);
export const accounts = signal<Account[]>([]);
export const categories = signal<Category[]>([]);
export const paymentMethods = signal<ListItem[]>([]);
export const incomeSources = signal<ListItem[]>([]);
/** Bumped after every write so screens re-query. */
export const dataVersion = signal(0);
export const ready = signal(false);
/** True while the PIN/fingerprint lock screen is shown. */
export const locked = signal(false);
/** Set when a newer app version is published; shows the update banner. */
export const updateAvailable = signal<import('./lib/update').UpdateInfo | null>(null);
export const fatal = signal<string | null>(null);

let repo: Repo;
export const useRepo = () => repo;

export async function init() {
  try {
    repo = await getRepo();
    const s = await repo.settings.get();
    applyTheme(s.theme, s.accent);
    locked.value = !!s.pinHash;
    await reloadRefs();
    ready.value = true;
    void scheduleCardReminders(repo).catch(() => {});
    void startupTasks();
  } catch (e) {
    fatal.value = String((e as Error)?.message ?? e);
  }
}

async function reloadRefs() {
  const [o, a, c, pm, is] = await Promise.all([
    repo.owners.list(true), repo.accounts.list(true), repo.categories.list({ includeArchived: true }),
    repo.lists.list('paymentMethod'), repo.lists.list('incomeSource'),
  ]);
  owners.value = o;
  accounts.value = a;
  categories.value = c;
  paymentMethods.value = pm;
  incomeSources.value = is;
}

/** Post due recurring entries and make the weekly backup. Failures are reported, never fatal. */
/** After a reinstall: offer the backup Android restored. Runs before anything writes a new snapshot. */
async function offerRestore() {
  const { findRestorableBackup, declineRestore } = await import('./lib/cloud-backup');
  const found = await findRestorableBackup(repo);
  if (!found) return;
  const when = new Date(found.createdAt).toLocaleString();
  if (!confirm(`Restore your backup?\n\nA backup from ${when} with ${found.txns} entries was found from before the app was reinstalled.\n\nRestore it now?`)) {
    declineRestore();
    return;
  }
  await repo.restoreSnapshot(found.snapshot);
  const s = await repo.settings.get();
  applyTheme(s.theme, s.accent);
  await changed();
  toast(`Restored ${found.txns} entries`);
}

async function startupTasks() {
  try { await offerRestore(); } catch (e) { toast(`Could not restore backup: ${(e as Error).message}`); }
  try {
    const { posted, failed } = await repo.recurring.runDue();
    if (posted.length) { await changed(); toast(`Added ${posted.length} recurring ${posted.length === 1 ? 'entry' : 'entries'}`); }
    if (failed.length) toast(`Recurring "${failed[0].name}" could not post: ${failed[0].error}`);
  } catch (e) { toast(`Recurring entries: ${(e as Error).message}`); }
  try {
    const { snapshotIfDue } = await import('./lib/cloud-backup');
    await snapshotIfDue(repo);
  } catch { /* storage full or unavailable: try again next time */ }
  try {
    const { autoBackupIfDue } = await import('./lib/backup');
    const where = await autoBackupIfDue(repo);
    if (where) toast(`Backup saved to ${where}`);
  } catch (e) { toast(`Automatic backup failed: ${(e as Error).message}`); }
  try {
    const { autoCheckIfDue } = await import('./lib/update');
    const info = await autoCheckIfDue(repo);
    if (info) updateAvailable.value = info;
  } catch { /* offline or rate-limited: try again next time */ }
}

/** Lock again after the app has been in the background for this long. */
const RELOCK_MS = 60_000;
let hiddenAt = 0;
export function onAppHidden() {
  hiddenAt = Date.now();
  // Keep the daily backup current with what was entered today.
  if (repo && dirtySinceSnapshot) {
    dirtySinceSnapshot = false;
    void import('./lib/cloud-backup').then(m => m.snapshotIfDue(repo, true)).catch(() => { dirtySinceSnapshot = true; });
  }
}
export async function onAppVisible() {
  if (!repo || !hiddenAt) return;
  const away = Date.now() - hiddenAt;
  hiddenAt = 0;
  if (away > RELOCK_MS && (await repo.settings.get()).pinHash) locked.value = true;
  if (away > 60 * 60_000) void startupTasks(); // e.g. left open overnight
}

/** Call after any write. */
/** Set by any edit; the next trip to the background refreshes the backup snapshot. */
let dirtySinceSnapshot = false;

export async function changed() {
  dirtySinceSnapshot = true;
  await reloadRefs();
  dataVersion.value++;
  void scheduleCardReminders(repo).catch(() => {});
}

export const ownerById = (id?: string) => owners.value.find(o => o.id === id);
export const accountById = (id?: string) => accounts.value.find(a => a.id === id);
export const activeAccounts = () => accounts.value.filter(a => a.status === 'active');
export const activeOwners = () => owners.value.filter(o => !o.archived);

/** Run an async query and re-run it whenever data changes or `deps` change. */
export function useData<T>(fn: (r: Repo) => Promise<T>, deps: unknown[] = []): T | undefined {
  const [value, setValue] = useState<T>();
  const version = dataVersion.value;
  useEffect(() => {
    let live = true;
    fn(repo).then(v => live && setValue(v), e => live && toast(String(e?.message ?? e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, ...deps]);
  return value;
}

// ------------------------------------------------------------ toast
export const toastMsg = signal<string | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string) {
  toastMsg.value = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastMsg.value = null), 3000);
}

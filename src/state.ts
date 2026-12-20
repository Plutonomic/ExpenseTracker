import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { getRepo, type Repo } from './db';
import { scheduleCardReminders } from './lib/alerts';
import type { Account, Category, ListItem, Owner } from './db';

/** Reference data used across screens. Reloaded after any change. */
export const owners = signal<Owner[]>([]);
export const accounts = signal<Account[]>([]);
export const categories = signal<Category[]>([]);
export const paymentMethods = signal<ListItem[]>([]);
export const incomeSources = signal<ListItem[]>([]);
/** Bumped after every write so screens re-query. */
export const dataVersion = signal(0);
export const ready = signal(false);
export const fatal = signal<string | null>(null);

let repo: Repo;
export const useRepo = () => repo;

export async function init() {
  try {
    repo = await getRepo();
    await reloadRefs();
    ready.value = true;
    void scheduleCardReminders(repo).catch(() => {});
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

/** Call after any write. */
export async function changed() {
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

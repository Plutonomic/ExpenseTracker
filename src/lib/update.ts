/**
 * Update check against the main repo's GitHub Releases. The newest release tag
 * (vX.Y.Z) is compared with this build's version.
 */
import type { Repo } from '../db/repo';

export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
/** Releases (APK + bundle) are published on the main repo, which must stay public for this check. */
export const RELEASES_REPO = 'Plutonomic/ExpenseTracker';
const API = `https://api.github.com/repos/${RELEASES_REPO}/releases/latest`;

export interface UpdateInfo { version: string; notes: string; apkUrl: string; pageUrl: string }

/** Compare dotted versions: >0 if a is newer than b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split(/[.-]/).map(n => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split(/[.-]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Returns the newer release, or null when already up to date. Throws on network errors. */
export async function fetchUpdate(current = APP_VERSION, fetcher: typeof fetch = fetch): Promise<UpdateInfo | null> {
  const res = await fetcher(API, { headers: { Accept: 'application/vnd.github+json' } });
  if (res.status === 404) return null; // no release published yet
  if (!res.ok) throw new Error(`Update server replied ${res.status}`);
  const rel = await res.json() as {
    tag_name: string; body?: string; html_url: string; draft?: boolean; prerelease?: boolean;
    assets?: { name: string; browser_download_url: string }[];
  };
  if (rel.draft || rel.prerelease || compareVersions(rel.tag_name, current) <= 0) return null;
  const apk = rel.assets?.find(a => a.name.toLowerCase().endsWith('.apk'));
  return {
    version: rel.tag_name.replace(/^v/i, ''),
    notes: (rel.body ?? '').trim(),
    apkUrl: apk?.browser_download_url ?? rel.html_url,
    pageUrl: rel.html_url,
  };
}

const PERIOD = { daily: 86_400_000, weekly: 7 * 86_400_000 } as const;

/** Run the periodic check if the user turned it on and it is due. Skips quietly when offline. */
export async function autoCheckIfDue(repo: Repo, now = Date.now()): Promise<UpdateInfo | null> {
  const s = await repo.settings.get();
  if (s.updateCheck === 'off') return null;
  if (s.lastUpdateCheck && now - s.lastUpdateCheck < PERIOD[s.updateCheck]) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  const info = await fetchUpdate();
  await repo.settings.set('lastUpdateCheck', now);
  return info;
}

/** Hand the APK link to the system browser, which downloads it; Android then offers to install. */
export function openDownload(url: string) {
  location.href = url;
}

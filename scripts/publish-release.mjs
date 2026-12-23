import { readFileSync } from 'node:fs';
// Publish the signed release APK and app bundle (AAB) to the binaries-only releases repo.
// Usage: npm run release:publish -- "notes markdown"   (needs GH_TOKEN, see docs/RELEASE.md)
import { execSync } from 'node:child_process';
const T = process.env.GH_TOKEN ?? execSync('git credential fill', { input: 'protocol=https\nhost=github.com\npath=Plutonomic/ExpenseTracker.git\nusername=Plutonomic\n\n' }).toString().match(/^password=(.*)$/m)?.[1];
if (!T) throw new Error('No GitHub token');
const V = JSON.parse(readFileSync('package.json', 'utf8')).version;
const files = { [`ExpenseTracker-${V}.apk`]: 'android/app/build/outputs/apk/release/app-release.apk', [`ExpenseTracker-${V}.aab`]: 'android/app/build/outputs/bundle/release/app-release.aab' };
const H = { Authorization: `Bearer ${T}`, Accept: 'application/vnd.github+json', 'User-Agent': 'release-script' };
const api = async (m, p, b) => {
  const r = await fetch(`https://api.github.com${p}`, { method: m, headers: { ...H, 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${m} ${p}: ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
  return j;
};
const REPO = 'Plutonomic/ExpenseTracker-releases';
let exists = (await fetch(`https://api.github.com/repos/${REPO}`, { headers: H })).ok;
if (!exists) {
  await api('POST', '/user/repos', { name: 'ExpenseTracker-releases', description: 'Expense Tracker for Android: app downloads (APK)', private: false, has_issues: false, has_wiki: false, has_projects: false, auto_init: false });
  console.log('created repo');
}
// README so the repo's default branch exists (releases need a commit to tag)
const readme = `# Expense Tracker: downloads

This repository only holds the Android app's release files.

**Install or update:** open [the latest release](https://github.com/${REPO}/releases/latest) on your phone and download the \`.apk\`.
Android asks once to allow installs from your browser.

Your data stays on your phone. Updates install over the old version and keep it.
The app can check for updates itself: **Settings → App updates**.

`;
const cur = await fetch(`https://api.github.com/repos/${REPO}/contents/README.md`, { headers: H }).then(r => r.ok ? r.json() : null);
await api('PUT', `/repos/${REPO}/contents/README.md`, { message: 'README', content: Buffer.from(readme).toString('base64'), ...(cur ? { sha: cur.sha } : {}) });
const notes = process.argv[2] || `Expense Tracker ${V}.\n\n**Install:** download \`ExpenseTracker-${V}.apk\` below on your phone and open it.`;
const rel = await api('POST', `/repos/${REPO}/releases`, { tag_name: `v${V}`, name: `Expense Tracker ${V}`, body: notes, draft: false, prerelease: false, make_latest: 'true' });
for (const [name, path] of Object.entries(files)) {
  const type = name.endsWith('.apk') ? 'application/vnd.android.package-archive' : 'application/octet-stream';
  const data = readFileSync(path);
  const r = await fetch(`https://uploads.github.com/repos/${REPO}/releases/${rel.id}/assets?name=${name}`, { method: 'POST', headers: { ...H, 'Content-Type': type }, body: data });
  if (!r.ok) throw new Error(`upload ${name}: ${r.status} ${await r.text()}`);
  console.log('uploaded', name, data.length);
}
console.log(rel.html_url);

// Same release on the main (source) repo, tagged on the current branch, but only once
// that commit is on GitHub (code is pushed by hand; a release cannot tag unpushed code).
const pushed = execSync('git branch -r --contains HEAD').toString().trim() !== '';
if (!pushed) console.log('Main repo release skipped: push this branch first, then re-run to add it there.');
else {
  const MAIN = 'Plutonomic/ExpenseTracker';
  const branch = execSync('git rev-parse --abbrev-ref HEAD').toString().trim();
  const mrel = await api('POST', `/repos/${MAIN}/releases`, { tag_name: `v${V}`, target_commitish: branch, name: `Expense Tracker ${V}`, body: notes, make_latest: 'true' });
  for (const [name, path] of Object.entries(files)) {
    const r = await fetch(`https://uploads.github.com/repos/${MAIN}/releases/${mrel.id}/assets?name=${name}`, { method: 'POST', headers: { ...H, 'Content-Type': name.endsWith('.apk') ? 'application/vnd.android.package-archive' : 'application/octet-stream' }, body: readFileSync(path) });
    if (!r.ok) throw new Error(`upload ${name} to ${MAIN}: ${r.status} ${await r.text()}`);
  }
  console.log(mrel.html_url);
}

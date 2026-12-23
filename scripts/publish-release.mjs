// Publish the signed release APK and app bundle (AAB) as a GitHub release on
// the main repo, tagged on the current commit. The app's update check reads
// this repo's latest release.
//
// Usage: npm run apk:release && git push && npm run release:publish -- "notes markdown"
// Uses the Plutonomic GitHub sign-in saved in git (or GH_TOKEN).
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const REPO = 'Plutonomic/ExpenseTracker';
const T = process.env.GH_TOKEN ?? execSync('git credential fill', {
  input: `protocol=https\nhost=github.com\npath=${REPO}.git\nusername=Plutonomic\n\n`,
}).toString().match(/^password=(.*)$/m)?.[1];
if (!T) throw new Error('No GitHub token');

const V = JSON.parse(readFileSync('package.json', 'utf8')).version;
const sha = execSync('git rev-parse HEAD').toString().trim();
if (!execSync('git branch -r --contains HEAD').toString().trim()) {
  throw new Error('This commit is not on GitHub yet. Run `git push` first, so the release tag points at the released code.');
}
const files = {
  [`ExpenseTracker-${V}.apk`]: ['android/app/build/outputs/apk/release/app-release.apk', 'application/vnd.android.package-archive'],
  [`ExpenseTracker-${V}.aab`]: ['android/app/build/outputs/bundle/release/app-release.aab', 'application/octet-stream'],
};
const notes = process.argv[2] || `Expense Tracker ${V}.\n\n**Install:** download \`ExpenseTracker-${V}.apk\` below on your phone and open it.`;

const H = { Authorization: `Bearer ${T}`, Accept: 'application/vnd.github+json', 'User-Agent': 'release-script' };

/** fetch with retries: this network sometimes times out connecting to GitHub. */
async function call(url, init = {}, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(300_000) });
      if (r.status >= 500 && i < tries) throw new Error(`HTTP ${r.status}`);
      return r;
    } catch (e) {
      if (i >= tries) throw e;
      console.log(`  retry ${i} (${e.cause?.code ?? e.message})`);
      await new Promise(res => setTimeout(res, 5000 * i));
    }
  }
}
const api = async (method, path, body) => {
  const r = await call(`https://api.github.com${path}`, { method, headers: { ...H, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
  return j;
};

// Reuse the release if an earlier run created it but failed while uploading.
const existing = await call(`https://api.github.com/repos/${REPO}/releases/tags/v${V}`, { headers: H });
const rel = existing.ok
  ? await existing.json()
  : await api('POST', `/repos/${REPO}/releases`, { tag_name: `v${V}`, target_commitish: sha, name: `Expense Tracker ${V}`, body: notes, make_latest: 'true' });

for (const [name, [path, type]] of Object.entries(files)) {
  if (rel.assets?.some(a => a.name === name)) { console.log(`${name} already uploaded`); continue; }
  const data = readFileSync(path);
  const r = await call(`https://uploads.github.com/repos/${REPO}/releases/${rel.id}/assets?name=${name}`, { method: 'POST', headers: { ...H, 'Content-Type': type }, body: data });
  if (!r.ok) throw new Error(`upload ${name}: ${r.status} ${await r.text()}`);
  console.log(`uploaded ${name} (${data.length} bytes)`);
}
console.log(rel.html_url);

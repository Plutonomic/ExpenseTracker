import { describe, expect, it } from 'vitest';
import { compareVersions, fetchUpdate } from './update';

const reply = (status: number, body?: unknown) =>
  (async () => new Response(body ? JSON.stringify(body) : null, { status })) as unknown as typeof fetch;

describe('update check', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('v1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.1.0', 'v1.1.0')).toBe(0);
    expect(compareVersions('1.1', '1.1.1')).toBeLessThan(0);
  });

  it('reports a newer release with its APK link', async () => {
    const info = await fetchUpdate('1.1.0', reply(200, {
      tag_name: 'v1.2.0', body: 'Fixes', html_url: 'https://x/rel',
      assets: [
        { name: 'app.aab', browser_download_url: 'https://x/a.aab' },
        { name: 'ExpenseTracker-1.2.0.apk', browser_download_url: 'https://x/a.apk' },
      ],
    }));
    expect(info).toEqual({ version: '1.2.0', notes: 'Fixes', apkUrl: 'https://x/a.apk', pageUrl: 'https://x/rel' });
  });

  it('is quiet when up to date, on prereleases, or with no releases', async () => {
    expect(await fetchUpdate('1.2.0', reply(200, { tag_name: 'v1.2.0', html_url: '' }))).toBeNull();
    expect(await fetchUpdate('1.0.0', reply(200, { tag_name: 'v2.0.0', prerelease: true, html_url: '' }))).toBeNull();
    expect(await fetchUpdate('1.0.0', reply(404))).toBeNull();
  });

  it('throws on server errors so a manual check can say so', async () => {
    await expect(fetchUpdate('1.0.0', reply(500))).rejects.toThrow('500');
  });
});

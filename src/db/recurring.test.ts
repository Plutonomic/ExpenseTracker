import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openTrackerDB } from './schema';
import { createRepo, ValidationError, type Repo } from './repo';
import { OWNER } from './seed';
import { dueDates, occurrence, describeRule, type Rule } from './recurrence';
import type { Account, TxnInput } from './types';

describe('occurrence maths', () => {
  it('keeps the 31st across short months and leap years', () => {
    const r: Rule = { freq: 'monthly', interval: 1, start: '2026-01-31' };
    expect([0, 1, 2, 3].map(k => occurrence(r, k))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    const leap: Rule = { freq: 'yearly', interval: 1, start: '2028-02-29' };
    expect([0, 1, 4].map(k => occurrence(leap, k))).toEqual(['2028-02-29', '2029-02-28', '2032-02-29']);
  });
  it('handles weekly, intervals, year wrap and end dates', () => {
    expect(occurrence({ freq: 'weekly', interval: 2, start: '2026-12-25' }, 1)).toBe('2027-01-08');
    expect(occurrence({ freq: 'monthly', interval: 3, start: '2026-11-15' }, 1)).toBe('2027-02-15');
    const r: Rule = { freq: 'monthly', interval: 1, start: '2026-10-05', end: '2026-12-05' };
    expect(dueDates(r, 0, '2027-03-01')).toEqual(['2026-10-05', '2026-11-05', '2026-12-05']);
    expect(dueDates(r, 1, '2026-11-04')).toEqual([]);
    expect(describeRule({ freq: 'monthly', interval: 1, start: '2026-12-05' })).toBe('Every month on day 5');
  });
});

describe('recurring schedules', () => {
  let repo: Repo;
  let hdfc: Account;
  let n = 0;
  beforeEach(async () => {
    repo = createRepo(await openTrackerDB(`rec-${++n}`));
    hdfc = (await repo.accounts.list()).find(a => a.name === 'HDFC Savings')!;
  });
  const rent = (): Extract<TxnInput, { type: 'expense' }> => ({
    type: 'expense', date: '2000-01-01', accountId: hdfc.id, ownerId: OWNER.me, amount: 7_500_00,
    category: 'Rent', description: 'Rent', notes: '',
  });

  it('posts missed occurrences once, and re-running posts nothing', async () => {
    const s = await repo.recurring.add({ name: 'Rent', template: rent(), rule: { freq: 'monthly', interval: 1, start: '2026-10-05' } });
    expect(s.nextDate).toBe('2026-10-05');

    const first = await repo.recurring.runDue('2026-12-20');
    expect(first.posted.map(t => t.date)).toEqual(['2026-10-05', '2026-11-05', '2026-12-05']);
    expect(first.posted[0]).toMatchObject({ id: `rec:${s.id}:2026-10-05`, recurringId: s.id, category: 'Rent' });
    expect((await repo.recurring.get(s.id))).toMatchObject({ posted: 3, nextDate: '2027-01-05' });

    expect((await repo.recurring.runDue('2026-12-20')).posted).toEqual([]);
    expect(await repo.txns.count()).toBe(3);
    expect((await repo.accounts.balance(hdfc.id)).balance).toBe(-22_500_00);
  });

  it('does not double-post if the counter was lost (crash between post and save)', async () => {
    const s = await repo.recurring.add({ name: 'Rent', template: rent(), rule: { freq: 'monthly', interval: 1, start: '2026-12-05' } });
    await repo.recurring.runDue('2026-12-20');
    await repo.recurring.update(s.id, {}); // counter intact
    // simulate a stale counter
    const raw = (await repo.recurring.get(s.id))!;
    await repo.recurring.update(s.id, { rule: { ...raw.rule } });
    const db = await openTrackerDB(`rec-${n}`);
    await db.put('recurring', { ...raw, posted: 0, nextDate: '2026-12-05' });
    expect((await repo.recurring.runDue('2026-12-20')).posted).toEqual([]);
    expect(await repo.txns.count()).toBe(1);
  });

  it('pauses, edits and deletes without touching posted entries', async () => {
    const s = await repo.recurring.add({ name: 'SIP', template: { ...rent(), category: 'Investment', amount: 1_500_00 }, rule: { freq: 'monthly', interval: 1, start: '2026-12-01' } });
    await repo.recurring.update(s.id, { active: false });
    expect((await repo.recurring.runDue('2026-12-20')).posted).toHaveLength(0);
    await repo.recurring.update(s.id, { active: true, template: { ...s.template, amount: 2_000_00 } });
    const { posted } = await repo.recurring.runDue('2026-12-20');
    expect(posted[0].amount).toBe(2_000_00);
    await repo.recurring.remove(s.id);
    expect(await repo.txns.count()).toBe(1);
  });

  it('reports a schedule whose account was archived instead of failing silently', async () => {
    await repo.txns.add({ ...rent(), date: '2026-01-01' }); // so the account archives instead of deleting
    await repo.recurring.add({ name: 'Rent', template: rent(), rule: { freq: 'monthly', interval: 1, start: '2026-12-05' } });
    await repo.accounts.archive(hdfc.id);
    const r = await repo.recurring.runDue('2026-12-20');
    expect(r.posted).toEqual([]);
    expect(r.failed[0].error).toMatch(/archived/);
  });

  it('validates schedules', async () => {
    await expect(repo.recurring.add({ name: '', template: rent(), rule: { freq: 'monthly', interval: 1, start: '2026-12-05' } })).rejects.toBeInstanceOf(ValidationError);
    await expect(repo.recurring.add({ name: 'x', template: rent(), rule: { freq: 'monthly', interval: 0, start: '2026-12-05' } })).rejects.toThrow('interval');
    await expect(repo.recurring.add({ name: 'x', template: { ...rent(), amount: 0 }, rule: { freq: 'monthly', interval: 1, start: '2026-12-05' } })).rejects.toThrow('Amount');
    await expect(repo.recurring.add({ name: 'x', template: rent(), rule: { freq: 'monthly', interval: 1, start: '2026-12-05', end: '2026-01-01' } })).rejects.toThrow('End date');
  });

  it('keeps the schedule link when a posted entry is edited', async () => {
    const s = await repo.recurring.add({ name: 'Rent', template: rent(), rule: { freq: 'monthly', interval: 1, start: '2026-12-05' } });
    const { posted: [t] } = await repo.recurring.runDue('2026-12-20');
    const edited = await repo.txns.update(t.id, { ...rent(), date: t.date, amount: 8_000_00 });
    expect(edited.recurringId).toBe(s.id);
  });
});

describe('receipts', () => {
  it('stores a photo with the transaction and deletes it with it', async () => {
    const repo = createRepo(await openTrackerDB('receipts-1'));
    const hdfc = (await repo.accounts.list()).find(a => a.name === 'HDFC Savings')!;
    const t = await repo.txns.add({ type: 'expense', date: '2026-12-05', accountId: hdfc.id, ownerId: OWNER.me, amount: 100_00, category: 'Shopping', description: 'x', notes: '' });
    await repo.receipts.put(t.id, new Blob(['jpeg-bytes'], { type: 'image/jpeg' }));
    const r = await repo.receipts.get(t.id);
    expect(r?.mime).toBe('image/jpeg');
    await expect(repo.receipts.put('nope', new Blob(['x']))).rejects.toThrow('not found');
    await repo.txns.remove(t.id);
    expect(await repo.receipts.count()).toBe(0);
  });
});

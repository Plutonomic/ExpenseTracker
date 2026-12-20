import { describe, expect, it } from 'vitest';
import { addDays, lastStatementDate, legsFor } from './ledger';
import type { Txn } from './types';

describe('statement dates', () => {
  it('handles month and year boundaries', () => {
    expect(lastStatementDate('2026-12-05', 5)).toBe('2026-12-05');
    expect(lastStatementDate('2026-12-04', 5)).toBe('2026-11-05');
    expect(lastStatementDate('2027-01-02', 5)).toBe('2026-12-05');
    expect(addDays('2026-12-25', 10)).toBe('2027-01-04');
  });
});

describe('legs', () => {
  const id = (() => { let i = 0; return () => `l${++i}`; })();
  const common = { id: 't', date: '2026-12-01', description: '', notes: '', createdAt: 0, updatedAt: 0 };
  it('transfers and reallocations net to zero', () => {
    const tr = legsFor({ ...common, type: 'transfer', fromAccountId: 'a', toAccountId: 'b', ownerId: 'me', amount: 500 } as Txn, id);
    const re = legsFor({ ...common, type: 'reallocation', accountId: 'a', fromOwnerId: 'x', toOwnerId: 'y', amount: 500, isLoan: false } as Txn, id);
    for (const legs of [tr, re]) expect(legs.reduce((s, l) => s + l.amount, 0)).toBe(0);
  });
});

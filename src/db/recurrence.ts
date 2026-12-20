/**
 * Recurrence rules. Pure date maths, no database.
 * Occurrence k (0-based) is computed from the start date, never from the
 * previous occurrence, so "31st monthly" stays on the 31st after February.
 */
import type { ISODate } from './types';

export type Freq = 'weekly' | 'monthly' | 'yearly';

export interface Rule {
  freq: Freq;
  /** Every N weeks/months/years (≥ 1). */
  interval: number;
  /** First occurrence; for monthly/yearly its day-of-month is kept (clamped to short months). */
  start: ISODate;
  /** Last allowed date (inclusive), optional. */
  end?: ISODate;
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y: number, m: number) => new Date(y, m, 0).getDate(); // m is 1-based

export function occurrence(rule: Rule, k: number): ISODate {
  const [y, m, d] = rule.start.split('-').map(Number);
  const step = Math.max(1, Math.floor(rule.interval)) * k;
  if (rule.freq === 'weekly') {
    const x = new Date(y, m - 1, d + 7 * step);
    return iso(x.getFullYear(), x.getMonth() + 1, x.getDate());
  }
  const months = rule.freq === 'monthly' ? step : 12 * step;
  const total = (m - 1) + months;
  const yy = y + Math.floor(total / 12);
  const mm = (total % 12) + 1;
  return iso(yy, mm, Math.min(d, daysIn(yy, mm)));
}

/** Dates of occurrences `from` index `k` that are due on or before `today` (capped). */
export function dueDates(rule: Rule, k: number, today: ISODate, cap = 60): ISODate[] {
  const out: ISODate[] = [];
  for (let i = k; out.length < cap; i++) {
    const date = occurrence(rule, i);
    if (date > today || (rule.end && date > rule.end)) break;
    out.push(date);
  }
  return out;
}

export function describeRule(rule: Rule): string {
  const n = Math.max(1, rule.interval);
  const unit = { weekly: 'week', monthly: 'month', yearly: 'year' }[rule.freq];
  const every = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  const [, m, d] = rule.start.split('-').map(Number);
  if (rule.freq === 'monthly') return `${every} on day ${d}`;
  if (rule.freq === 'yearly') return `${every} on ${d} ${new Date(2000, m - 1, 1).toLocaleString('en-IN', { month: 'short' })}`;
  return `${every} on ${new Date(rule.start).toLocaleString('en-IN', { weekday: 'long' })}`;
}

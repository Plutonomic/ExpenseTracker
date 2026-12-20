import type { Paise } from '../db/types';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

/** Format paise as rupees with Indian grouping, e.g. 12345600 → ₹1,23,456. */
export const formatINR = (paise: Paise): string => inr.format((paise || 0) / 100) /* no "-₹0" */.replace(/\.00$/, '');

/** Parse user/Excel input ("1,234.5", 1234.5, "₹ 10") into integer paise; NaN if invalid. */
export function toPaise(v: number | string): Paise {
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

export const fromPaise = (p: Paise): number => p / 100;

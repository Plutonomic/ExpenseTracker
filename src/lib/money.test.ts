import { describe, it, expect } from 'vitest';
import { formatINR, toPaise, fromPaise } from './money';

describe('money', () => {
  it('formats with Indian grouping', () => expect(formatINR(12345600)).toBe('₹1,23,456'));
  it('keeps paise', () => expect(formatINR(1050)).toBe('₹10.50'));
  it('never shows minus zero', () => expect(formatINR(-0)).toBe('₹0'));
  it('parses strings and numbers', () => {
    expect(toPaise('1,234.5')).toBe(123450);
    expect(toPaise('₹ 10')).toBe(1000);
    expect(toPaise(0.1 + 0.2)).toBe(30); // no float drift
    expect(toPaise('abc')).toBeNaN();
  });
  it('round-trips', () => expect(fromPaise(toPaise(696))).toBe(696));
});

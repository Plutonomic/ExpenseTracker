import { describe, it, expect } from 'vitest';
import { formatINR } from './money';

describe('formatINR', () => {
  it('uses Indian grouping', () => expect(formatINR(123456)).toBe('₹1,23,456'));
  it('keeps paise', () => expect(formatINR(10.5)).toBe('₹10.50'));
});

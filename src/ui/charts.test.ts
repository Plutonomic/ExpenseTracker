import { describe, expect, it } from 'vitest';
import { compactINR } from './charts';

describe('compactINR', () => {
  it('keeps a decimal only when needed', () => {
    expect(compactINR(12_500_00)).toBe('₹12.5k');
    expect(compactINR(25_000_00)).toBe('₹25k');
    expect(compactINR(5_000_00)).toBe('₹5k');
    expect(compactINR(1_25_000_00)).toBe('₹1.3L');
    expect(compactINR(2_00_00_000_00)).toBe('₹2Cr');
    expect(compactINR(900_00)).toBe('₹900');
    expect(compactINR(-1_500_00)).toBe('-₹1.5k');
  });
});

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

/** Format a rupee amount with Indian digit grouping, e.g. ₹1,23,456. */
export const formatINR = (n: number): string => inr.format(n).replace(/\.00$/, '');

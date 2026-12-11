import { describe, expect, it } from 'vitest';
import { formatFare, formatHours, formatMonth, formatRand } from './format.ts';

describe('formatRand', () => {
  it.each([
    [1800, 'R18'],
    [1850, 'R18.50'],
    [1805, 'R18.05'],
    [50, 'R0.50'],
    [50000, 'R500'],
  ])('%i cents → %s', (cents, text) => expect(formatRand(cents)).toBe(text));
});

describe('formatMonth', () => {
  it('writes the month and year in SAST', () => {
    expect(formatMonth('2026-03-04T10:00:00Z')).toBe('Mar 2026');
    // 23:00 UTC on 31 March is already 1 April in South Africa.
    expect(formatMonth('2026-03-31T23:00:00Z')).toBe('Apr 2026');
  });
});

describe('formatFare', () => {
  it('always shows a fare with its date (rule 14)', () => {
    expect(formatFare(1800, '2026-03-04T10:00:00Z')).toBe('R18 · reported Mar 2026');
    expect(formatFare(null, null)).toBe('Fare unknown');
  });
});

describe('formatHours', () => {
  it.each([
    [null, null, 'Hours unknown'],
    ['05:30', '19:00', '05:30–19:00'],
    ['22:00', '04:00', '22:00–04:00 · overnight'],
    ['06:00', '06:00', 'All day'],
    ['05:30', null, 'From 05:30'],
    [null, '19:00', 'Until 19:00'],
  ] as const)('%s–%s → %s', (start, end, text) => expect(formatHours(start, end)).toBe(text));
});

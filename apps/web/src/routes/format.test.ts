import { describe, expect, it } from 'vitest';
import { formatDay, formatFare, formatHours, formatMonth, formatRand, formatScore } from './format.ts';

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

describe('formatDay', () => {
  it('writes the day, month and year in SAST', () => {
    expect(formatDay('2026-12-25T10:00:00Z')).toBe('25 Dec 2026');
    expect(formatDay('2026-12-24T22:30:00Z')).toBe('25 Dec 2026'); // 00:30 SAST
  });
});

describe('formatScore', () => {
  it('signs the score', () => {
    expect(formatScore(3)).toBe('+3');
    expect(formatScore(0)).toBe('0');
    expect(formatScore(-2)).toBe('−2');
  });
});

import { describe, expect, it } from 'vitest';
import { formatDistance, parseRands } from './format.ts';

describe('formatDistance', () => {
  it.each([
    [0, '0 m'],
    [34.6, '35 m'],
    [99.4, '99 m'],
    [101, '100 m'],
    [148, '150 m'],
  ])('formats %f m as %s', (metres, text) => {
    expect(formatDistance(metres)).toBe(text);
  });
});

describe('parseRands', () => {
  it.each([
    ['18', 1800],
    ['R18', 1800],
    [' r 18.5 ', 1850],
    ['18,50', 1850],
    ['0.05', 5],
    ['500', 50_000],
  ])('reads %j as %i cents', (input, cents) => {
    expect(parseRands(input)).toBe(cents);
  });

  it.each(['', '0', '0.00', '500.01', '1000', '18.555', 'eighteen', '-5'])('refuses %j', (input) => {
    expect(parseRands(input)).toBeNull();
  });
});

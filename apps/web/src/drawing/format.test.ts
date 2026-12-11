import { describe, expect, it } from 'vitest';
import { formatDistance } from './format.ts';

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

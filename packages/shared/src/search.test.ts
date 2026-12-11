import { describe, expect, it } from 'vitest';
import { SEARCH_MAX_CHARS } from './limits.ts';
import { SearchQuerySchema, isSearchable } from './search.ts';

describe('SearchQuerySchema', () => {
  it('trims and collapses whitespace', () => {
    expect(SearchQuerySchema.parse({ q: '  Main   Reef ' }).q).toBe('Main Reef');
  });
  it('needs 2 to 100 characters', () => {
    expect(SearchQuerySchema.safeParse({ q: ' a ' }).success).toBe(false);
    expect(SearchQuerySchema.safeParse({ q: 'ab' }).success).toBe(true);
    expect(SearchQuerySchema.safeParse({ q: 'x'.repeat(SEARCH_MAX_CHARS + 1) }).success).toBe(false);
    expect(SearchQuerySchema.safeParse({}).success).toBe(false);
  });
});

describe('isSearchable', () => {
  it.each([['', false], [' a ', false], ['ab', true], ['a b', true]] as const)('%j → %s', (q, expected) => {
    expect(isSearchable(q)).toBe(expected);
  });
});

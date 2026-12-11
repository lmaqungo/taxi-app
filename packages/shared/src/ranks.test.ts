import { describe, expect, it } from 'vitest';
import { RANK_NAME_MAX } from './limits.ts';
import { CreateRankSchema, NearbyRanksQuerySchema, RankNameSchema, formatLngLat } from './ranks.ts';

describe('RankNameSchema', () => {
  it('trims and collapses inner whitespace', () => {
    expect(RankNameSchema.parse('  Bree   Taxi\tRank ')).toBe('Bree Taxi Rank');
  });

  it('accepts names with digits and punctuation', () => {
    expect(RankNameSchema.parse("Bara Taxi Rank – Platform 3 (Soweto's)")).toBe("Bara Taxi Rank – Platform 3 (Soweto's)");
  });

  it.each([
    ['too short', 'ab'],
    ['too short once trimmed', '  ab  '],
    ['too long', 'a'.repeat(RANK_NAME_MAX + 1)],
    ['without a letter', '123 45'],
    ['with a control character', 'Bree\u0000Rank'],
  ])('rejects a name that is %s', (_label, name) => {
    expect(RankNameSchema.safeParse(name).success).toBe(false);
  });

  it(`accepts exactly ${RANK_NAME_MAX} characters`, () => {
    expect(RankNameSchema.safeParse('a'.repeat(RANK_NAME_MAX)).success).toBe(true);
  });
});

describe('NearbyRanksQuerySchema', () => {
  it('parses "lng,lat" and round-trips with formatLngLat', () => {
    expect(NearbyRanksQuerySchema.parse({ at: formatLngLat([28.0473, -26.2041]) })).toEqual({ at: [28.0473, -26.2041] });
  });

  it.each([
    ['missing', undefined],
    ['one number', '28.04'],
    ['three numbers', '28,-26,1'],
    ['not numbers', 'a,b'],
    ['swapped (lat,lng)', '-26.2041,28.0473'],
    ['outside South Africa', '0,0'],
  ])('rejects a position that is %s', (_label, at) => {
    expect(NearbyRanksQuerySchema.safeParse({ at }).success).toBe(false);
  });
});

describe('CreateRankSchema', () => {
  it('defaults confirmDuplicate to false and cleans the name', () => {
    expect(CreateRankSchema.parse({ name: ' Bree  Rank ', location: [28.04, -26.2] })).toEqual({
      name: 'Bree Rank',
      location: [28.04, -26.2],
      confirmDuplicate: false,
    });
  });

  it('rejects swapped coordinates', () => {
    expect(CreateRankSchema.safeParse({ name: 'Bree Rank', location: [-26.2, 28.04] }).success).toBe(false);
  });
});

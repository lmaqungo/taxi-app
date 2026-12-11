import { describe, expect, it } from 'vitest';
import { VoteBodySchema, roundWinner, routeStatus } from './votes.ts';

describe('routeStatus (§5 Status)', () => {
  it('is new below a net score of 3 and confirmed from 3', () => {
    expect(routeStatus({ net: -4, roundScores: null })).toBe('new');
    expect(routeStatus({ net: 2, roundScores: null })).toBe('new');
    expect(routeStatus({ net: 3, roundScores: null })).toBe('confirmed');
    expect(routeStatus({ net: 40, roundScores: null })).toBe('confirmed');
  });

  it('is contested when the top two round scores are both at least 3 and within 2', () => {
    expect(routeStatus({ net: 0, roundScores: [3, 3] })).toBe('contested');
    expect(routeStatus({ net: 0, roundScores: [5, 3] })).toBe('contested');
    expect(routeStatus({ net: 0, roundScores: [1, 4, 6, 0] })).toBe('contested'); // 6 and 4
  });

  it('takes precedence over confirmed', () => {
    expect(routeStatus({ net: 10, roundScores: [4, 3] })).toBe('contested');
  });

  it('is not contested when the second score is below 3, or the gap is over 2', () => {
    expect(routeStatus({ net: 3, roundScores: [3, 2] })).toBe('confirmed');
    expect(routeStatus({ net: 0, roundScores: [6, 3] })).toBe('new');
    expect(routeStatus({ net: 0, roundScores: [9] })).toBe('new'); // a single submission can't be contested
    expect(routeStatus({ net: 3, roundScores: [] })).toBe('confirmed');
  });
});

describe('roundWinner (rule 7)', () => {
  const s = (submissionId: string, roundScore: number) => ({ submissionId, roundScore });

  it('picks the highest round score', () => {
    expect(roundWinner('cur', [s('cur', 1), s('upd', 2)])).toBe('upd');
    expect(roundWinner('cur', [s('cur', 4), s('upd', 2)])).toBe('cur');
    expect(roundWinner('cur', [s('cur', -1), s('a', 0), s('b', -3)])).toBe('a');
  });

  it('keeps the current submission on a tie for the top, or a round nobody voted in', () => {
    expect(roundWinner('cur', [s('cur', 2), s('upd', 2)])).toBe('cur');
    expect(roundWinner('cur', [s('cur', 0), s('upd', 0)])).toBe('cur');
    expect(roundWinner('cur', [s('cur', 0), s('a', 3), s('b', 3)])).toBe('cur'); // two updates tie
    expect(roundWinner('cur', [])).toBe('cur');
  });
});

describe('VoteBodySchema', () => {
  it('takes +1 or -1 only', () => {
    expect(VoteBodySchema.parse({ value: 1 })).toEqual({ value: 1 });
    expect(VoteBodySchema.parse({ value: -1 })).toEqual({ value: -1 });
    expect(VoteBodySchema.safeParse({ value: 0 }).success).toBe(false);
    expect(VoteBodySchema.safeParse({ value: 2 }).success).toBe(false);
    expect(VoteBodySchema.safeParse({}).success).toBe(false);
  });
});

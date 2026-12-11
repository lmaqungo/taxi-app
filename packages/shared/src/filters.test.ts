import { describe, expect, it } from 'vitest';
import { NO_FILTERS, matchesFilters, operatingAt, panelFilterCount, sastMinutes, type FilterableRoute } from './filters.ts';

const RANK_A = '5eed0001-0000-4000-8000-000000000001';
const RANK_B = '5eed0001-0000-4000-8000-000000000002';
/** 10:00 SAST. */
const NOW = new Date('2026-12-11T08:00:00Z');

const route = (r: Partial<FilterableRoute> = {}): FilterableRoute => ({
  originRankId: null,
  destinationRankId: null,
  operatingStart: null,
  operatingEnd: null,
  fareCents: null,
  updatedAt: '2026-12-01T00:00:00Z',
  status: 'new',
  ...r,
});

describe('sastMinutes', () => {
  it('is UTC+2 all year', () => {
    expect(sastMinutes(new Date('2026-12-11T08:00:00Z'))).toBe(10 * 60);
    expect(sastMinutes(new Date('2026-06-11T22:30:00Z'))).toBe(30); // 00:30 the next day
    expect(sastMinutes(new Date('2026-06-11T21:59:00Z'))).toBe(23 * 60 + 59);
  });
});

describe('operatingAt', () => {
  const at = (h: number, m = 0) => h * 60 + m;
  it('is unknown unless both times are set', () => {
    expect(operatingAt(null, null, at(10))).toBe('unknown');
    expect(operatingAt('05:00', null, at(10))).toBe('unknown');
    expect(operatingAt(null, '20:00', at(10))).toBe('unknown');
  });
  it('runs from the start up to (not including) the end', () => {
    expect(operatingAt('05:00', '20:00', at(5))).toBe('running');
    expect(operatingAt('05:00', '20:00', at(19, 59))).toBe('running');
    expect(operatingAt('05:00', '20:00', at(20))).toBe('stopped');
    expect(operatingAt('05:00', '20:00', at(4, 59))).toBe('stopped');
  });
  it('runs overnight when the end is before the start (rule 12)', () => {
    expect(operatingAt('22:00', '04:00', at(23))).toBe('running');
    expect(operatingAt('22:00', '04:00', at(3, 59))).toBe('running');
    expect(operatingAt('22:00', '04:00', at(4))).toBe('stopped');
    expect(operatingAt('22:00', '04:00', at(12))).toBe('stopped');
  });
  it('runs all day when start equals end', () => {
    expect(operatingAt('06:00', '06:00', at(2))).toBe('running');
  });
});

describe('matchesFilters', () => {
  it('passes everything with no filters', () => {
    expect(matchesFilters(route(), NO_FILTERS, NOW)).toBe(true);
  });

  it('rank: keeps routes that start or end at it', () => {
    const f = { ...NO_FILTERS, rankId: RANK_A };
    expect(matchesFilters(route({ originRankId: RANK_A }), f, NOW)).toBe(true);
    expect(matchesFilters(route({ destinationRankId: RANK_A }), f, NOW)).toBe(true);
    expect(matchesFilters(route({ originRankId: RANK_B }), f, NOW)).toBe(false);
  });

  it('destination rank: keeps only routes ending there', () => {
    const f = { ...NO_FILTERS, destinationRankId: RANK_A };
    expect(matchesFilters(route({ destinationRankId: RANK_A }), f, NOW)).toBe(true);
    expect(matchesFilters(route({ originRankId: RANK_A }), f, NOW)).toBe(false);
  });

  it('operating now: drops stopped routes, keeps unknown hours', () => {
    const f = { ...NO_FILTERS, operatingNow: true };
    expect(matchesFilters(route({ operatingStart: '05:00', operatingEnd: '20:00' }), f, NOW)).toBe(true);
    expect(matchesFilters(route({ operatingStart: '22:00', operatingEnd: '04:00' }), f, NOW)).toBe(false);
    expect(matchesFilters(route(), f, NOW)).toBe(true);
  });

  it('max fare: keeps known fares up to the cap, drops unknown fares', () => {
    const f = { ...NO_FILTERS, maxFareCents: 2000 };
    expect(matchesFilters(route({ fareCents: 2000 }), f, NOW)).toBe(true);
    expect(matchesFilters(route({ fareCents: 2001 }), f, NOW)).toBe(false);
    expect(matchesFilters(route(), f, NOW)).toBe(false);
  });

  it('updated within: compares with now', () => {
    const f = { ...NO_FILTERS, updatedWithinDays: 30 as const };
    expect(matchesFilters(route({ updatedAt: '2026-11-12T08:00:00Z' }), f, NOW)).toBe(true);
    expect(matchesFilters(route({ updatedAt: '2026-11-11T07:59:00Z' }), f, NOW)).toBe(false);
    expect(matchesFilters(route({ updatedAt: '2026-11-11T07:59:00Z' }), { ...f, updatedWithinDays: 90 }, NOW)).toBe(true);
  });

  it('status: keeps only the chosen statuses (hide new routes drops new)', () => {
    const hideNew = { ...NO_FILTERS, statuses: ['confirmed', 'contested'] as const };
    expect(matchesFilters(route({ status: 'confirmed' }), hideNew, NOW)).toBe(true);
    expect(matchesFilters(route({ status: 'contested' }), hideNew, NOW)).toBe(true);
    expect(matchesFilters(route({ status: 'new' }), hideNew, NOW)).toBe(false);
    expect(matchesFilters(route({ status: 'new' }), { ...NO_FILTERS, statuses: [] }, NOW)).toBe(false);
  });

  it('combines filters with AND', () => {
    const f = { ...NO_FILTERS, rankId: RANK_A, maxFareCents: 2000 };
    expect(matchesFilters(route({ originRankId: RANK_A, fareCents: 1800 }), f, NOW)).toBe(true);
    expect(matchesFilters(route({ originRankId: RANK_A, fareCents: 2500 }), f, NOW)).toBe(false);
    expect(matchesFilters(route({ fareCents: 1800 }), f, NOW)).toBe(false);
  });
});

describe('panelFilterCount', () => {
  it('counts the panel filters, not the rank chosen in search', () => {
    expect(panelFilterCount(NO_FILTERS)).toBe(0);
    expect(panelFilterCount({ ...NO_FILTERS, rankId: RANK_A })).toBe(0);
    expect(panelFilterCount({ ...NO_FILTERS, operatingNow: true, maxFareCents: 1000, updatedWithinDays: 90, destinationRankId: RANK_B })).toBe(4);
  });

  it('counts a narrowed status set once', () => {
    expect(panelFilterCount({ ...NO_FILTERS, statuses: ['confirmed'] })).toBe(1);
    expect(panelFilterCount({ ...NO_FILTERS, statuses: ['new', 'contested', 'confirmed'] })).toBe(0);
  });
});

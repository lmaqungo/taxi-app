import { describe, expect, it } from 'vitest';
import { NO_FILTERS, type RouteProperties } from '@taxi/shared';
import { EMPTY_FILTERS, clearPanel, hidesNew, operatingCounts, setHideNew, toRouteFilters, withStatus } from './filterState.ts';

const RANK = { rankId: '5eed0001-0000-4000-8000-000000000001', name: 'Northgate Mall' };
const OTHER = { rankId: '5eed0001-0000-4000-8000-000000000002', name: 'Cosmo City Ext 8' };

describe('toRouteFilters', () => {
  it('maps the state to the shared filters', () => {
    expect(toRouteFilters(EMPTY_FILTERS)).toEqual(NO_FILTERS);
    expect(
      toRouteFilters({
        atRank: RANK,
        destinationRank: OTHER,
        operatingNow: true,
        maxFareCents: 2000,
        updatedWithinDays: 30,
        statuses: ['confirmed'],
      }),
    ).toEqual({
      rankId: RANK.rankId,
      destinationRankId: OTHER.rankId,
      operatingNow: true,
      maxFareCents: 2000,
      updatedWithinDays: 30,
      statuses: ['confirmed'],
    });
  });
});

describe('clearPanel', () => {
  it("clears the panel's filters and keeps the rank from search", () => {
    const set = {
      atRank: RANK,
      destinationRank: OTHER,
      operatingNow: true,
      maxFareCents: 2000,
      updatedWithinDays: 90 as const,
      statuses: ['contested'] as const,
    };
    expect(clearPanel(set)).toEqual({ ...EMPTY_FILTERS, atRank: RANK });
  });
});

describe('status filter and hide new routes (§8)', () => {
  it('shows all statuses by default', () => {
    expect(EMPTY_FILTERS.statuses).toEqual(['confirmed', 'contested', 'new']);
    expect(hidesNew(EMPTY_FILTERS)).toBe(false);
  });

  it('hide new routes is the "new" box of the status filter', () => {
    const hidden = setHideNew(EMPTY_FILTERS, true);
    expect(hidden.statuses).toEqual(['confirmed', 'contested']);
    expect(hidesNew(hidden)).toBe(true);
    expect(hidesNew(withStatus(EMPTY_FILTERS, 'new', false))).toBe(true);
    expect(setHideNew(hidden, false).statuses).toEqual(['confirmed', 'contested', 'new']);
  });

  it('keeps the usual order whatever the order of the clicks', () => {
    const f = withStatus(withStatus(withStatus(EMPTY_FILTERS, 'confirmed', false), 'new', false), 'confirmed', true);
    expect(f.statuses).toEqual(['confirmed', 'contested']);
  });
});

describe('operatingCounts', () => {
  const route = (operatingStart: string | null, operatingEnd: string | null) =>
    ({ operatingStart, operatingEnd }) as RouteProperties;
  it('counts running routes and routes with unknown hours', () => {
    const now = new Date('2026-12-11T08:00:00Z'); // 10:00 SAST
    expect(operatingCounts([route('05:00', '20:00'), route('22:00', '04:00'), route(null, null), route('05:00', null)], now)).toEqual({
      running: 1,
      unknown: 2,
    });
  });
});

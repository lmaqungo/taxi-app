import { describe, expect, it } from 'vitest';
import { NO_FILTERS, type RouteProperties } from '@taxi/shared';
import { EMPTY_FILTERS, clearPanel, operatingCounts, toRouteFilters } from './filterState.ts';

const RANK = { rankId: '5eed0001-0000-4000-8000-000000000001', name: 'Northgate Mall' };
const OTHER = { rankId: '5eed0001-0000-4000-8000-000000000002', name: 'Cosmo City Ext 8' };

describe('toRouteFilters', () => {
  it('maps the state to the shared filters', () => {
    expect(toRouteFilters(EMPTY_FILTERS)).toEqual(NO_FILTERS);
    expect(
      toRouteFilters({ atRank: RANK, destinationRank: OTHER, operatingNow: true, maxFareCents: 2000, updatedWithinDays: 30 }),
    ).toEqual({ rankId: RANK.rankId, destinationRankId: OTHER.rankId, operatingNow: true, maxFareCents: 2000, updatedWithinDays: 30 });
  });
});

describe('clearPanel', () => {
  it("clears the panel's filters and keeps the rank from search", () => {
    const set = { atRank: RANK, destinationRank: OTHER, operatingNow: true, maxFareCents: 2000, updatedWithinDays: 90 as const };
    expect(clearPanel(set)).toEqual({ ...EMPTY_FILTERS, atRank: RANK });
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

import { describe, expect, it } from 'vitest';
import type { Place } from '../api.ts';
import { groupOptions, moveActive, searchOptions } from './options.ts';

const place: Place = { id: 'p1', name: 'Soweto, Gauteng', center: [27.86, -26.26], bbox: null };
const rank = { rankId: '5eed0001-0000-4000-8000-000000000001', name: 'Northgate Mall', location: [27.94, -26.06] as [number, number] };
const route = { routeId: '5eed0002-0000-4000-8000-000000000001', name: 'Slovenia Street roadside pickup → Northgate Mall', nickname: 'via Malibongwe' };

describe('searchOptions', () => {
  it('lists places, then ranks, then routes', () => {
    const options = searchOptions([place], [rank], [route]);
    expect(options.map((o) => [o.kind, o.label])).toEqual([
      ['place', 'Soweto, Gauteng'],
      ['rank', 'Northgate Mall'],
      ['route', 'Slovenia Street roadside pickup → Northgate Mall'],
    ]);
    expect(options[2]).toMatchObject({ detail: 'via Malibongwe' });
    expect(new Set(options.map((o) => o.key)).size).toBe(3);
  });
});

describe('groupOptions', () => {
  it('groups consecutive kinds, keeping each index in the whole list', () => {
    const groups = groupOptions(searchOptions([place], [rank, { ...rank, rankId: '5eed0001-0000-4000-8000-000000000002' }], []));
    expect(groups.map((g) => [g.kind, g.items.map((i) => i.index)])).toEqual([
      ['place', [0]],
      ['rank', [1, 2]],
    ]);
    expect(groupOptions([])).toEqual([]);
  });
});

describe('moveActive', () => {
  it('starts at either end and wraps', () => {
    expect(moveActive(-1, 3, 1)).toBe(0);
    expect(moveActive(-1, 3, -1)).toBe(2);
    expect(moveActive(2, 3, 1)).toBe(0);
    expect(moveActive(0, 3, -1)).toBe(2);
    expect(moveActive(0, 0, 1)).toBe(-1);
  });
});

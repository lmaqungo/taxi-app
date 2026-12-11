import { describe, expect, it } from 'vitest';
import { ENDPOINT_LABEL_MAX, FARE_MAX_CENTS, MAX_DOTS } from './limits.ts';
import {
  CreateRouteSchema,
  LegsRequestSchema,
  TimeOfDaySchema,
  endpointName,
  roadsideLabel,
  routeName,
} from './routes.ts';

const A: [number, number] = [28.04, -26.2];
const B: [number, number] = [28.05, -26.2];
const RANK = '5eed0001-0000-4000-8000-000000000001';

describe('LegsRequestSchema', () => {
  it('accepts runs of two or more points', () => {
    expect(LegsRequestSchema.safeParse({ runs: [[A, B], [B, A, B]] }).success).toBe(true);
  });

  it('rejects a run of one point, no runs, and points outside South Africa', () => {
    expect(LegsRequestSchema.safeParse({ runs: [[A]] }).success).toBe(false);
    expect(LegsRequestSchema.safeParse({ runs: [] }).success).toBe(false);
    expect(LegsRequestSchema.safeParse({ runs: [[A, [0, 0]]] }).success).toBe(false);
  });

  it('caps the legs of one request at a whole route', () => {
    const run = (n: number) => Array.from({ length: n }, (_, i) => [28 + i / 1000, -26.2] as [number, number]);
    expect(LegsRequestSchema.safeParse({ runs: [run(MAX_DOTS)] }).success).toBe(true);
    expect(LegsRequestSchema.safeParse({ runs: [run(MAX_DOTS + 1)] }).success).toBe(false);
    expect(LegsRequestSchema.safeParse({ runs: [run(MAX_DOTS), run(2)] }).success).toBe(false);
  });
});

describe('TimeOfDaySchema', () => {
  it.each(['00:00', '05:30', '23:59'])('accepts %s', (t) => expect(TimeOfDaySchema.safeParse(t).success).toBe(true));
  it.each(['24:00', '5:30', '12:60', '12:00:00', ''])('rejects %j', (t) => expect(TimeOfDaySchema.safeParse(t).success).toBe(false));
});

describe('CreateRouteSchema', () => {
  const points = [{ at: A }, { at: B }];

  it('needs only two points; every detail is optional', () => {
    expect(CreateRouteSchema.parse({ points })).toEqual({ points });
  });

  it('accepts an overnight route (end before start, rule 12)', () => {
    const r = CreateRouteSchema.parse({ points, operatingStart: '22:00', operatingEnd: '04:30' });
    expect(r).toMatchObject({ operatingStart: '22:00', operatingEnd: '04:30' });
  });

  it('cleans up free text', () => {
    const r = CreateRouteSchema.parse({ points, originLabel: '  Cosmo   City  Ext 3 ', nickname: 'via\tMain Reef Rd' });
    expect(r).toMatchObject({ originLabel: 'Cosmo City Ext 3', nickname: 'via Main Reef Rd' });
  });

  it.each([
    ['one point', { points: [{ at: A }] }],
    ['too many points', { points: Array.from({ length: MAX_DOTS + 1 }, () => ({ at: A })) }],
    ['a fare of 0', { points, fareCents: 0 }],
    ['a fare over the cap', { points, fareCents: FARE_MAX_CENTS + 1 }],
    ['a fractional fare', { points, fareCents: 12.5 }],
    ['an empty label', { points, originLabel: '   ' }],
    ['a long label', { points, destinationLabel: 'x'.repeat(ENDPOINT_LABEL_MAX + 1) }],
    ['a control character', { points, nickname: 'a\u0007b' }],
    ['a bad rank id', { points: [{ at: A, rankId: 'nope' }, { at: B }] }],
  ])('rejects %s', (_label, body) => {
    expect(CreateRouteSchema.safeParse(body).success).toBe(false);
  });

  it('accepts the fare cap', () => {
    expect(CreateRouteSchema.safeParse({ points, fareCents: FARE_MAX_CENTS }).success).toBe(true);
  });

  it('refuses a label on a rank end', () => {
    expect(CreateRouteSchema.safeParse({ points: [{ at: A, rankId: RANK }, { at: B }], originLabel: 'X' }).success).toBe(false);
    expect(CreateRouteSchema.safeParse({ points: [{ at: A }, { at: B, rankId: RANK }], destinationLabel: 'X' }).success).toBe(false);
    expect(CreateRouteSchema.safeParse({ points: [{ at: A, rankId: RANK }, { at: B }], destinationLabel: 'X' }).success).toBe(true);
  });
});

describe('roadsideLabel', () => {
  it('names a roadside end after its street', () => {
    expect(roadsideLabel('Main Reef Rd', 'origin')).toBe('Main Reef Rd roadside pickup');
    expect(roadsideLabel('Main Reef Rd', 'destination')).toBe('Main Reef Rd roadside drop-off');
    expect(roadsideLabel(null, 'origin')).toBe('Roadside pickup');
  });
});

describe('endpointName and routeName', () => {
  const rank = { rankName: 'Bree Taxi Rank', label: null, street: null };
  const labelled = { rankName: null, label: 'Kine Centre', street: 'Commissioner Street' };
  const street = { rankName: null, label: null, street: 'Main Reef Road' };
  const nothing = { rankName: null, label: null, street: null };

  it('uses the rank name, then the label, then the nearest street', () => {
    expect(endpointName(rank, 'origin')).toBe('Bree Taxi Rank');
    expect(endpointName(labelled, 'origin')).toBe('Kine Centre');
    expect(endpointName(street, 'origin')).toBe('Main Reef Road roadside pickup');
    expect(endpointName(street, 'destination')).toBe('Main Reef Road roadside drop-off');
    expect(endpointName(nothing, 'destination')).toBe('Roadside drop-off');
  });

  it('joins origin and destination with an arrow', () => {
    expect(routeName(rank, street)).toBe('Bree Taxi Rank → Main Reef Road roadside drop-off');
  });
});

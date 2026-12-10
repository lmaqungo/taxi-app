import { HealthResponseSchema } from '@taxi/shared';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { warmUp } from '../src/geo/index.ts';
import { testDb } from './helpers.ts';

const { pool } = testDb();
const app = createApp({ pool });

afterAll(() => pool.end());

describe('GET /api/health', () => {
  it('reports the spatial extensions and the imported road network', async () => {
    const res = await request(app).get('/api/health').expect(200);
    const body = HealthResponseSchema.parse(res.body);
    expect(body.db.postgis).toMatch(/^3\./);
    expect(body.db.pgrouting).toMatch(/^4\./);
    // Tests run after `pnpm roads:import` (locally the Gauteng clip, on CI the fixture).
    expect(body.db.roads?.edges).toBeGreaterThan(0);
    expect(body.db.roads?.vertices).toBeGreaterThan(0);
  });
});

describe('unknown routes', () => {
  it('return JSON 404', async () => {
    const res = await request(app).get('/api/nope').expect(404);
    expect(res.body).toEqual({ error: 'not found' });
  });
});

describe('warmUp', () => {
  it('prewarms the roads and opens every pool connection', async () => {
    const messages: string[] = [];
    const log = { info: (m: string) => messages.push(m), warn: (m: string) => messages.push(m) };
    await warmUp(pool, log);
    expect(messages.some((m) => m.startsWith('geo: prewarmed'))).toBe(true);
    expect(pool.totalCount).toBe(4);
  });
});

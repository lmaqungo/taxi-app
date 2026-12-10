import { LngLatSchema } from '@taxi/shared';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler, HttpError, parseInput } from '../src/http.ts';

describe('parseInput', () => {
  it('returns the parsed value', () => {
    expect(parseInput(LngLatSchema, [28.05, -26.2])).toEqual([28.05, -26.2]);
  });

  it('throws a 400 HttpError with the zod issues', () => {
    try {
      parseInput(LngLatSchema, [-26.2, 28.05]);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(400);
      expect((err as HttpError).details).toBeInstanceOf(Array);
    }
  });
});

describe('errorHandler', () => {
  const app = express();
  app.use(express.json());
  app.post('/point', (req, res) => {
    res.json({ point: parseInput(LngLatSchema, req.body) });
  });
  app.get('/boom', () => {
    throw new Error('secret detail');
  });
  app.use(errorHandler);

  it('turns invalid input into a JSON 400', async () => {
    const res = await request(app).post('/point').send([0, 0]).expect(400);
    expect(res.body).toMatchObject({ error: 'invalid input' });
  });

  it('hides unexpected errors behind a JSON 500', async () => {
    const original = console.error;
    console.error = () => {};
    try {
      const res = await request(app).get('/boom').expect(500);
      expect(res.body).toEqual({ error: 'internal error' });
    } finally {
      console.error = original;
    }
  });
});

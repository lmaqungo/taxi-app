import express from 'express';
import { coveredSegments, computeNodeRoute, computePath, createPool, warmUp } from './geo.ts';
import { CoveredRequestSchema, NodeRouteRequestSchema, PathRequestSchema } from './schemas.ts';
import { databaseUrl } from './env.ts';

const pool = createPool(databaseUrl());
const app = express();
app.use(express.json({ limit: '5mb' }));

app.post('/api/covered', async (req, res, next) => {
  const parsed = CoveredRequestSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues });
  try {
    const t0 = performance.now();
    const segments = await coveredSegments(pool, parsed.data.area, parsed.data.coverage);
    res.json({ timingMs: performance.now() - t0, segments });
  } catch (err) {
    next(err);
  }
});

app.post('/api/path', async (req, res, next) => {
  const parsed = PathRequestSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues });
  try {
    const { area, origin, destination, params } = parsed.data;
    res.json(await computePath(pool, area, origin, destination, params));
  } catch (err) {
    next(err);
  }
});

app.post('/api/route-nodes', async (req, res, next) => {
  const parsed = NodeRouteRequestSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues });
  try {
    const { origin, nodes, destination, params } = parsed.data;
    res.json(await computeNodeRoute(pool, [origin, ...nodes, ...(destination ? [destination] : [])], params));
  } catch (err) {
    next(err);
  }
});

const port = Number(process.env.PORT ?? 8787);
const t0 = performance.now();
await warmUp(pool);
console.log(`warm-up done in ${(performance.now() - t0).toFixed(0)} ms`);
app.listen(port, () => console.log(`m0 server on http://localhost:${port}`));

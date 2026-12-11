import { ROUND_JOB_INTERVAL_MS } from '@taxi/shared';
import { createApp } from './app.ts';
import { createAuth } from './auth.ts';
import { createPool, createPrisma } from './db.ts';
import { loadEnv } from './env.ts';
import { warmUp } from './geo/index.ts';
import { closeDueRounds } from './geo/rounds.ts';

const env = loadEnv();
const pool = createPool(env.databaseUrl);
const prisma = createPrisma(pool);
const auth = createAuth({ prisma, secret: env.betterAuthSecret, baseURL: env.betterAuthUrl });
await warmUp(pool, console);

const server = createApp({ pool, prisma, auth }).listen(env.port, () => {
  console.info(`api: listening on http://localhost:${env.port}`);
});

// Closes review rounds when they are due (§7.4.7). Reads close a due round too, so a late
// or failed run never shows a stale result.
const roundJob = setInterval(() => {
  closeDueRounds(pool, new Date()).catch((err: unknown) => console.error('rounds: closing due rounds failed', err));
}, ROUND_JOB_INTERVAL_MS);

function shutdown(): void {
  clearInterval(roundJob);
  server.close(() => void pool.end());
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

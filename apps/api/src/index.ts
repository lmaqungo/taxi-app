import { createApp } from './app.ts';
import { createAuth } from './auth.ts';
import { createPool, createPrisma } from './db.ts';
import { loadEnv } from './env.ts';
import { warmUp } from './geo/index.ts';

const env = loadEnv();
const pool = createPool(env.databaseUrl);
const prisma = createPrisma(pool);
const auth = createAuth({ prisma, secret: env.betterAuthSecret, baseURL: env.betterAuthUrl });
await warmUp(pool, console);

const server = createApp({ pool, prisma, auth }).listen(env.port, () => {
  console.info(`api: listening on http://localhost:${env.port}`);
});

function shutdown(): void {
  server.close(() => void pool.end());
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

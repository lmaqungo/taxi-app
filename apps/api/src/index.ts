import { createApp } from './app.ts';
import { createPool } from './db.ts';
import { loadEnv } from './env.ts';
import { warmUp } from './geo/index.ts';

const env = loadEnv();
const pool = createPool(env.databaseUrl);
await warmUp(pool, console);

const server = createApp({ pool }).listen(env.port, () => {
  console.info(`api: listening on http://localhost:${env.port}`);
});

function shutdown(): void {
  server.close(() => void pool.end());
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

import { existsSync } from 'node:fs';

export interface Env {
  databaseUrl: string;
  port: number;
}

/** Reads settings, loading the repo-root .env if present (Node's built-in loader, no dotenv). */
export function loadEnv(): Env {
  const rootEnv = new URL('../../../.env', import.meta.url);
  if (!process.env['DATABASE_URL'] && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

  const databaseUrl = process.env['DATABASE_URL'];
  if (!databaseUrl) throw new Error('DATABASE_URL is not set (run `pnpm dev` once, or copy .env.example to .env)');
  const port = Number(process.env['PORT'] ?? 3000);
  if (!Number.isInteger(port) || port <= 0) throw new Error(`PORT is not a valid port: ${process.env['PORT']}`);
  return { databaseUrl, port };
}

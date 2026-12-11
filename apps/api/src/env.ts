import { existsSync } from 'node:fs';

export interface Env {
  databaseUrl: string;
  port: number;
  /** Signs session cookies. Generated into .env by scripts/ensure-env.mjs. */
  betterAuthSecret: string;
  /** The origin the browser sees (the web app, which proxies /api to this server). */
  betterAuthUrl: string;
}

/** Reads settings, loading the repo-root .env if present (Node's built-in loader, no dotenv). */
export function loadEnv(): Env {
  const rootEnv = new URL('../../../.env', import.meta.url);
  if (!process.env['DATABASE_URL'] && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

  const databaseUrl = process.env['DATABASE_URL'];
  if (!databaseUrl) throw new Error('DATABASE_URL is not set (run `pnpm dev` once, or copy .env.example to .env)');
  const port = Number(process.env['PORT'] ?? 3000);
  if (!Number.isInteger(port) || port <= 0) throw new Error(`PORT is not a valid port: ${process.env['PORT']}`);

  const betterAuthSecret = process.env['BETTER_AUTH_SECRET'] ?? '';
  if (betterAuthSecret.length < 32) {
    throw new Error('BETTER_AUTH_SECRET is missing or shorter than 32 characters (run `node scripts/ensure-env.mjs`)');
  }
  const betterAuthUrl = process.env['BETTER_AUTH_URL'] || 'http://localhost:5173';
  if (!URL.canParse(betterAuthUrl)) throw new Error(`BETTER_AUTH_URL is not a URL: ${betterAuthUrl}`);

  return { databaseUrl, port, betterAuthSecret, betterAuthUrl };
}

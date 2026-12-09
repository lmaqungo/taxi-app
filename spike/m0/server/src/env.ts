import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Reads DATABASE_URL, loading spike/m0/.env if present (Node's built-in loader, no dotenv). */
export function databaseUrl(): string {
  const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
  if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (copy spike/m0/.env.example to spike/m0/.env)');
  return url;
}

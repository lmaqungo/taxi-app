import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// The repo-root .env holds DATABASE_URL (Node's built-in loader, no dotenv).
const rootEnv = new URL('../../.env', import.meta.url);
if (!process.env['DATABASE_URL'] && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  datasource: { url: process.env['DATABASE_URL'] ?? '' },
});

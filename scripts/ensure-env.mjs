// Prepares the repo-root .env so `pnpm dev` works from a fresh clone:
// - copies .env.example to .env on first run;
// - adds any key that .env.example has and .env lacks (so older .env files keep working);
// - generates a random BETTER_AUTH_SECRET when it is empty. It stays local: .env is git-ignored.
import { randomBytes } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const keysOf = (text) =>
  new Map(
    text
      .split(/\r?\n/)
      .map((line) => line.match(/^([A-Z0-9_]+)=(.*)$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2]]),
  );

if (!existsSync('.env')) {
  copyFileSync('.env.example', '.env');
  console.log('Created .env from .env.example');
}

const example = keysOf(readFileSync('.env.example', 'utf8'));
const current = keysOf(readFileSync('.env', 'utf8'));
const missing = [...example].filter(([key]) => !current.has(key));
if (missing.length > 0) {
  const text = readFileSync('.env', 'utf8');
  const lead = text.length > 0 && !text.endsWith('\n') ? '\n' : '';
  appendFileSync('.env', lead + missing.map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  console.log(`Added to .env: ${missing.map(([k]) => k).join(', ')}`);
}

const env = readFileSync('.env', 'utf8');
if (/^BETTER_AUTH_SECRET=\s*$/m.test(env)) {
  const secret = randomBytes(32).toString('base64url');
  writeFileSync('.env', env.replace(/^BETTER_AUTH_SECRET=\s*$/m, `BETTER_AUTH_SECRET=${secret}`));
  console.log('Generated BETTER_AUTH_SECRET in .env');
}

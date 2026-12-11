import { execSync } from 'node:child_process';

/** Deletes the users, ranks and routes the tests created (apps/api/scripts/e2e-cleanup.ts). */
export default function teardown(): void {
  execSync('pnpm --filter @taxi/api e2e:cleanup', { stdio: 'inherit' });
}

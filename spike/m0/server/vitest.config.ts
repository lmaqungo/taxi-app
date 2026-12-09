import { defineConfig } from 'vitest/config';

// DB integration tests run many real pgRouting queries; the per-query latency
// budget is asserted inside the tests, so the harness timeout is generous.
export default defineConfig({
  test: { testTimeout: 60_000, hookTimeout: 60_000, fileParallelism: false },
});

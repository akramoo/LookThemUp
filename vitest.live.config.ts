import { defineConfig } from 'vitest/config';

// Live tests hit the real public APIs (no keys needed). Run: pnpm test:live
export default defineConfig({
  test: { include: ['tests/live/**/*.test.ts'], testTimeout: 120000, fileParallelism: false },
});

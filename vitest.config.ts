import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'apps/*/test/**/*.test.tsx'],
    // SQLite file databases must not be hammered by parallel workers.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 90_000,
    globalSetup: ['./scripts/test/global-setup.ts'],
  },
});

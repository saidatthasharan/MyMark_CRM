import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Integration files share one throwaway database: run files one at a time.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 60000,
    env: { GEMINI_API_KEY: '' }, // tests always use the deterministic AI fallback; never call a paid API
  },
});

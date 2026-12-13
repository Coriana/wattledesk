import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['server/**/*.test.ts'],
    isolate: true,
    // Fresh SQLite databases and password hashing can take longer on ARM boards.
    hookTimeout: 30_000,
    testTimeout: 20000,
  },
});

import { defineConfig } from 'vitest/config'
import tsconfigPaths from 'vite-tsconfig-paths'

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: 'node',
    // Real database and bcrypt in every test: the default 5 s is tight on a loaded machine (CI, shards)
    testTimeout: 15_000,
    hookTimeout: 15_000, // the cleanup after each test empties the same database
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    fileParallelism: false,
    env: {
      DATABASE_URL:
        process.env.DATABASE_URL_TEST ??
        'postgresql://tramita:tramita@localhost:5433/tramita_test',
      // Its own Redis database, like the e2e (/1): test keys and jobs never land in the development one
      REDIS_URL: process.env.REDIS_URL_TEST ?? 'redis://localhost:6390/2',
      NODE_ENV: 'test',
    },
    coverage: {
      provider: 'v8',
      include: ['src/modules/**', 'src/lib/**'],
      thresholds: { lines: 80, functions: 80 },
    },
  },
})

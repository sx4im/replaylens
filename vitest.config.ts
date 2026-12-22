import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const streamingPerf = 'packages/core/src/perf/streaming-perf.test.ts';
const timelinePerf = 'packages/web/src/components/Timeline.test.tsx';

export default defineConfig({
  resolve: {
    alias: {
      '@replaylens/core': path.resolve(rootDir, 'packages/core/src/index.ts'),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['packages/*/src/**/*.test.ts'],
          exclude: [...configDefaults.exclude, streamingPerf],
        },
      },
      {
        extends: true,
        test: {
          name: 'web',
          include: ['packages/web/src/**/*.test.tsx'],
          exclude: [...configDefaults.exclude, timelinePerf],
          environment: 'jsdom',
        },
      },
      // Run each wall-clock check without competition from other Vitest workers.
      {
        extends: true,
        test: { name: 'streaming', include: [streamingPerf], sequence: { groupOrder: 1 } },
      },
      {
        extends: true,
        test: {
          name: 'timeline',
          include: [timelinePerf],
          environment: 'jsdom',
          sequence: { groupOrder: 2 },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/core/src/**/*.ts'],
      exclude: ['packages/core/src/**/*.test.ts', 'packages/core/src/perf/**'],
      reporter: ['text', 'json-summary'],
      thresholds: { lines: 90, branches: 90 },
    },
  },
});

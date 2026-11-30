import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'shared', root: './packages/shared', include: ['src/**/*.test.ts'] } },
      { test: { name: 'sim', root: './packages/sim', include: ['src/**/*.test.ts'] } },
      { test: { name: 'client', root: './apps/client', include: ['src/**/*.test.ts'] } },
    ],
  },
});

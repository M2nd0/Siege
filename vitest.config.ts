import { defineConfig } from 'vitest/config';

/** `SLOW=1` runs only the `*.slow.test.ts` files (pnpm test:slow); the default run skips them. */
const slow = process.env.SLOW === '1';
const pick = (root: string, inc: string[]) => ({
  root,
  include: slow ? inc.map((g) => g.replace('.test.ts', '.slow.test.ts')) : inc,
  exclude: slow ? [] : ['**/*.slow.test.ts', '**/node_modules/**'],
});

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'shared', ...pick('./packages/shared', ['src/**/*.test.ts']) } },
      { test: { name: 'sim', ...pick('./packages/sim', ['src/**/*.test.ts']) } },
      { test: { name: 'server', ...pick('./apps/server', ['src/**/*.test.ts']) } },
      { test: { name: 'tools', ...pick('.', ['tools/**/*.test.ts']) } },
      { test: { name: 'client', ...pick('./apps/client', ['src/**/*.test.ts']) } },
    ],
  },
});

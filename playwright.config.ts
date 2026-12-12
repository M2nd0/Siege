import { defineConfig, devices } from '@playwright/test';

/** `E2E_BASE_URL=https://…` runs the specs against a deployed Worker (no local servers). */
const remote = process.env.E2E_BASE_URL;
const proxy = process.env.HTTPS_PROXY;

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  fullyParallel: true,
  // Software WebGL is CPU-bound: more parallel pages starve each other's frames.
  workers: 2,
  reporter: 'list',
  use: {
    baseURL: remote ?? 'http://localhost:5173',
    trace: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        // Software WebGL in headless Chromium.
        launchOptions: {
          args: [
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
            // Audio starts without a click, so the real Web Audio path runs in the tests (P14).
            '--autoplay-policy=no-user-gesture-required',
          ],
          ...(remote && proxy ? { proxy: { server: proxy } } : {}),
        },
      },
    },
  ],
  webServer: remote
    ? []
    : [
        {
          command: 'pnpm --filter @siege/client dev',
          url: 'http://localhost:5173',
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
        },
        {
          // Worker + MatchDO for the online specs (the client dev server proxies /api and /ws).
          command: 'pnpm --filter @siege/server dev',
          url: 'http://localhost:8787/api/health',
          reuseExistingServer: !process.env.CI,
          timeout: 90_000,
        },
      ],
});

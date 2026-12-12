import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

type Bench = {
  p95Ms: number;
  avgMs: number;
  ragdollsPeak: number;
  chunksPeak: number;
  particlesPeak: number;
  frames: number;
  level: string;
  draws: number;
  triangles: number;
};

/** P13: the benchmark scene runs, spawns ragdolls, chunks and particles, and reports p95. */
for (const level of ['low', 'medium', 'high'] as const) {
  test(`bench scene (${level}) reports frame times`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.goto(`/?bench=1&gfx=${level}&secs=${process.env.BENCH_SECS ?? 6}`);
    await page.waitForFunction(() => window.__bench && !('running' in window.__bench), null, {
      timeout: 200_000,
    });
    const r = (await page.evaluate(() => window.__bench)) as Bench;
    console.log(`BENCH ${JSON.stringify(r)}`);
    expect(r.level).toBe(level);
    expect(r.frames).toBeGreaterThan(3);
    expect(r.ragdollsPeak).toBeGreaterThan(0);
    expect(r.chunksPeak).toBeGreaterThan(0);
    expect(r.particlesPeak).toBeGreaterThan(0);
    if (level === 'high') {
      mkdirSync('e2e/artifacts', { recursive: true });
      await page.screenshot({ path: 'e2e/artifacts/bench.png' });
    }
    expect(errors).toEqual([]);
  });
}

/** P13-2/3: a real bot match produces staggers and ragdolls without console errors. */
test('local match: staggers and ragdolls appear', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?dev=local&bot=medium&autopilot=hard&side=def&fast=1&seed=5');
  await page.waitForFunction(() => (window.__siege?.battle().ragdolls ?? 0) > 0, null, {
    timeout: 200_000,
  });
  const b = await page.evaluate(() => window.__siege!.battle());
  expect(b.staggers).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

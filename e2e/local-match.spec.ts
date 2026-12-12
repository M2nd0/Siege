import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/**
 * P6-7 skeleton of the local match test (TECH_PLAN §15.4): the local sim source starts a match
 * against the bot and the canvas shows the scene. P7 extends it (buy units, send a wave, hero
 * mode, ROUND_END).
 */
test('local match starts and the canvas is not blank', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?dev=local&bot=easy&fast=1&seed=11');
  await expect(page.getByTestId('match-phase')).toHaveText(/PREP|COUNTDOWN|BATTLE/, {
    timeout: 30_000,
  });
  await expect(page.locator('canvas.scene-canvas')).toHaveCount(1);
  await page.waitForFunction(() => (window.__siege?.state.snapshots ?? 0) > 5);
  // The sim runs: ticks advance, map structures are drawn.
  const t0 = await page.evaluate(() => window.__siege!.state.hud!.tick);
  await page.waitForTimeout(500);
  const t1 = await page.evaluate(() => window.__siege!.state.hud!.tick);
  expect(t1).toBeGreaterThan(t0);
  expect(await page.evaluate(() => window.__siege!.entityCount())).toBeGreaterThan(50);
  // Non-blank: many distinct colours on a 16×16 pixel grid.
  const colors = await page.evaluate(() => window.__siege!.sampleColors());
  expect(colors).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

/** P7-5: the local match is played through PREP → BATTLE → ROUND_END with the HUD. */
test('local match reaches ROUND_END', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/?dev=local&bot=easy&side=def&fast=1&seed=12');
  await expect(page.getByTestId('topbar')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => window.__siege?.state.hud?.phase === 'ROUND_END', null, {
    timeout: 150_000,
    polling: 250,
  });
  await expect(page.getByTestId('round-end')).toBeVisible();
  expect(errors).toEqual([]);
});

/** P6-3: overview screenshot showing the castle, moat, forest and routes. */
test('overview screenshot', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?dev=local&bot=medium&shot=overview&seed=3&side=def');
  await page.waitForFunction(() => window.__siege?.shotReady === true, null, { timeout: 80_000 });
  await page.waitForTimeout(500);
  mkdirSync('e2e/artifacts', { recursive: true });
  await page.screenshot({ path: 'e2e/artifacts/overview.png' });
  expect(await page.evaluate(() => window.__siege!.sampleColors())).toBeGreaterThan(40);
});

/** P6-4: with latency 120 ms and jitter 30 ms units move without teleporting. */
test('interpolated movement is smooth under simulated latency', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(
    '/?dev=local&bot=hard&autopilot=hard&side=att&fast=1&seed=5&latency=120&jitter=30&loss=0.02',
  );
  await page.waitForFunction(() => window.__siege?.state.hud?.phase === 'BATTLE', null, {
    timeout: 60_000,
  });
  const maxStep = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const s = window.__siege!.state;
        const last = new Map<number, { x: number; z: number }>();
        let worst = 0;
        const start = performance.now();
        let prevT = start;
        const loop = (): void => {
          const now = performance.now();
          const dt = (now - prevT) / 1000;
          prevT = now;
          for (const e of s.interp.sample(now)) {
            if (e.e.kind !== 'Unit') continue;
            const p = last.get(e.e.id);
            // Step per second of frame time; fast=1 runs the sim at 4× (units ≤ 3.2 m/s).
            if (p && dt > 0) worst = Math.max(worst, Math.hypot(e.x - p.x, e.z - p.z) / dt);
            last.set(e.e.id, { x: e.x, z: e.z });
          }
          if (now - start < 3000) requestAnimationFrame(loop);
          else resolve(worst);
        };
        requestAnimationFrame(loop);
      }),
  );
  // Fastest unit 3.2 m/s × 4 (fast), knockback 10 m/s × 4: a 2 m jump in one frame is ~120 m/s.
  expect(maxStep).toBeLessThan(80);
});

/** P11-5: equipped cosmetics of both players reach the renderer (placeholder tints). */
test('equipped cosmetics of both players are applied', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(
    '/?dev=local&bot=easy&fast=1&seed=13' +
      '&eq0=army_color_crimson,skin_knight_steel,wall_style_basalt&eq1=army_color_emerald',
  );
  await expect(page.getByTestId('topbar')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => (window.__siege?.state.snapshots ?? 0) > 3);
  const looks = await page.evaluate(() => window.__siege!.looks());
  expect(looks[0]).toEqual({ team: 0xb3202a, skin: { knight: 0xc9d1d9 }, wall: 0x4a4f57 });
  expect(looks[1]).toEqual({ team: 0x1f9d63 });
  expect(await page.evaluate(() => window.__siege!.sampleColors())).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

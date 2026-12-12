import type { Scene } from 'three';
import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/** P12-3..5: a battle drawn with the real models (rigs present, no errors, close-up saved). */
test('battle uses real models with rigs', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?dev=local&bot=medium&autopilot=hard&side=def&fast=1&seed=5');
  await page.waitForFunction(() => window.__siege?.state.hud?.phase === 'BATTLE', null, {
    timeout: 90_000,
  });
  await page.waitForTimeout(12_000);
  const info = await page.evaluate(() => {
    const s = (window as unknown as { scene: Scene }).scene;
    let rigs = 0;
    let models = 0;
    s.traverse((o) => {
      if (o.userData.rig) rigs++;
      if (o.name.startsWith('unit.') || o.name.startsWith('struct.')) models++;
    });
    return { rigs, models };
  });
  expect(info.models).toBeGreaterThan(5);
  expect(info.rigs).toBeGreaterThan(5);
  mkdirSync('e2e/artifacts', { recursive: true });
  await page.screenshot({ path: 'e2e/artifacts/battle-models.png' });
  expect(errors).toEqual([]);
});

/** The placeholder path stays available as a fallback. */
test('?placeholders=1 draws no model rigs', async ({ page }) => {
  await page.goto('/?dev=local&bot=easy&placeholders=1&fast=1&seed=2');
  await page.waitForFunction(() => (window.__siege?.state.snapshots ?? 0) > 3, null, {
    timeout: 60_000,
  });
  const rigs = await page.evaluate(() => {
    const s = (window as unknown as { scene: Scene }).scene;
    let n = 0;
    s.traverse((o) => {
      if (o.userData.rig) n++;
    });
    return n;
  });
  expect(rigs).toBe(0);
});

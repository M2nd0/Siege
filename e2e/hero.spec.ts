import { expect, test, type Page } from '@playwright/test';

/** P8 hero mode (TECH_PLAN §17 P8-1, P8-5). */

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

test.describe.configure({ timeout: 180_000 });

/** DEF with a knight (normal speed), waits for BATTLE and a free toggle. */
async function intoBattle(page: Page, seed: number): Promise<void> {
  await page.goto(`/?dev=local&bot=easy&side=def&hero=knight&seed=${seed}`);
  await expect(page.getByTestId('ready-btn')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => window.__siege!.commander()!.cmd({ t: 'ready' }));
  await page.waitForFunction(() => window.__siege?.state.hud?.phase === 'BATTLE', null, {
    timeout: 90_000,
    polling: 250,
  });
  await page.waitForFunction(
    () => {
      const o = window.__siege?.state.hud?.ownHero;
      return !!o && o.alive && o.toggleIn === 0;
    },
    null,
    { timeout: 30_000, polling: 250 },
  );
}

test('P8-1/P8-4: F enters hero mode, F again returns to command after the exit bar', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await intoBattle(page, 31);
  await page.keyboard.press('KeyF');
  await expect(page.getByTestId('hero-hud')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('crosshair')).toBeVisible();
  await expect(page.getByTestId('hero-hp')).toBeVisible();
  await expect(page.getByTestId('ab-Q')).toBeVisible();
  await expect(page.getByTestId('hero-core-bar')).toBeVisible();
  await expect(page.getByTestId('killfeed')).toBeAttached();
  // No minimap in hero mode (§11.5).
  await expect(page.getByTestId('minimap')).toHaveCount(0);
  // FOV and view distance in hero mode.
  await page.waitForFunction(() => window.__siege!.hero()!.blend === 1, null, { timeout: 20_000 });
  const cam = await page.evaluate(() => {
    const c = (window as unknown as { __THREE_CAMERA__: { fov: number; far: number } })
      .__THREE_CAMERA__;
    return { fov: c.fov, far: c.far };
  });
  expect(cam.far).toBe(70);
  expect(cam.fov).toBeCloseTo(80, 0);
  // Walk forward: the predicted position moves and the server agrees.
  const p0 = await page.evaluate(() => window.__siege!.hero()!.position()!);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(3000);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(600);
  const p1 = await page.evaluate(() => window.__siege!.hero()!.position()!);
  expect(Math.hypot(p1.x - p0.x, p1.z - p0.z)).toBeGreaterThan(1);
  const srv = await page.evaluate(() => {
    const e = window.__siege!.state.ownHero()!;
    return { x: e.x, z: e.z };
  });
  expect(Math.hypot(p1.x - srv.x, p1.z - srv.z)).toBeLessThan(3);

  // Exit: bar for 1.5 s, then the commander HUD is back.
  await page.waitForFunction(() => window.__siege!.state.hud!.ownHero!.toggleIn === 0, null, {
    timeout: 20_000,
    polling: 200,
  });
  await page.keyboard.press('KeyF');
  // The 1.5 s bar is shorter than a software-WebGL frame interval: assert it through state.
  await page.waitForFunction(
    () => {
      const o = window.__siege!.state.hud!.ownHero!;
      return o.exitIn > 0 || !o.heroMode;
    },
    null,
    { timeout: 10_000, polling: 50 },
  );
  await expect(page.getByTestId('topbar')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('hero-hud')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('P8-5: the DEF command wheel "Guards to core" issues the order', async ({ page }) => {
  const errors = trackErrors(page);
  await intoBattle(page, 32);
  await page.keyboard.press('KeyF');
  await expect(page.getByTestId('hero-hud')).toBeVisible({ timeout: 20_000 });
  // Buy guards through the purchase wheel first so that the order has recipients.
  const bought = await page.evaluate(() => window.__siege!.hero()!.chooseWheel('buyFootmen'));
  expect(bought.ok).toBe(true);
  await page.waitForFunction(
    () =>
      [...window.__siege!.state.latest.values()].some(
        (e) => e.kind === 'Unit' && e.type === 'footman',
      ),
    null,
    { timeout: 30_000, polling: 250 },
  );
  await page.keyboard.down('KeyG');
  await expect(page.getByTestId('wheel')).toBeVisible();
  // Pointer offset towards the first option (top of the wheel).
  await page.evaluate(() =>
    window.dispatchEvent(new MouseEvent('mousemove', { movementX: 0, movementY: -100 })),
  );
  await expect(page.getByTestId('wheel-guardsToCore')).toHaveClass(/on/);
  await page.keyboard.up('KeyG');
  await page.waitForFunction(() => window.__siege!.hero()!.lastWheel !== null, null, {
    timeout: 10_000,
  });
  const last = await page.evaluate(() => window.__siege!.hero()!.lastWheel);
  expect(last).toEqual({ option: 'guardsToCore', ok: true });
  expect(errors).toEqual([]);
});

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

test.describe.configure({ timeout: 240_000 });
// Software WebGL cost scales with pixels; 1280×720 is the smallest desktop size the gate allows.
test.use({ viewport: { width: 1280, height: 720 } });

/** DOM updates need a rendered frame (≈ 1 fps in software WebGL when pages run in parallel). */
const DOM_WAIT = 60_000;

/** Hero mode is on in the game state (does not depend on a React refresh). */
const inHeroMode = (page: Page) =>
  page.waitForFunction(() => window.__siege?.state.hud?.ownHero?.heroMode === true, null, {
    timeout: 60_000,
    polling: 250,
  });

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
  await inHeroMode(page);
  // FOV and view distance in hero mode.
  // Read blend and camera in the same task: under software WebGL a frame can pass between two
  // separate calls, and the far plane is only 70 while the blend is exactly 1.
  const camHandle = await page.waitForFunction(
    () => {
      const c = (window as unknown as { __THREE_CAMERA__: { fov: number; far: number } })
        .__THREE_CAMERA__;
      return window.__siege!.hero()!.blend === 1 ? { fov: c.fov, far: c.far } : null;
    },
    null,
    { timeout: 30_000, polling: 100 },
  );
  const cam = (await camHandle.jsonValue()) as { fov: number; far: number };
  expect(cam.far).toBe(70);
  expect(cam.fov).toBeCloseTo(80, 0);
  // Walk forward until the predicted position has moved (state-driven: at ~1 fps the frame-capped
  // input handling makes a fixed 3 s walk cover a load-dependent distance, and the sim keeps
  // running in real time, so the DOM checks come after the movement checks).
  const p0 = await page.evaluate(() => window.__siege!.hero()!.position()!);
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(
      ([x, z]) => {
        const p = window.__siege!.hero()?.position();
        return !p || Math.hypot(p.x - x!, p.z - z!) > 1.5;
      },
      [p0.x, p0.z],
      { timeout: 40_000, polling: 100 },
    );
  } finally {
    await page.keyboard.up('KeyW');
  }
  const p1 = await page.evaluate(() => window.__siege!.hero()?.position() ?? null);
  if (!p1) {
    const hud = await page.evaluate(() => window.__siege!.state.hud?.ownHero);
    throw new Error(
      `hero left hero mode while walking (killed in the real-time sim?): ${JSON.stringify(hud)}`,
    );
  }
  expect(Math.hypot(p1.x - p0.x, p1.z - p0.z)).toBeGreaterThan(1);
  // The server position catches up with the prediction (inputs are sent every 50 ms).
  await page.waitForFunction(
    () => {
      const p = window.__siege!.hero()?.position();
      const e = window.__siege!.state.ownHero();
      return !!p && !!e && Math.hypot(p.x - e.x, p.z - e.z) < 3;
    },
    null,
    { timeout: 20_000, polling: 100 },
  );
  await expect(page.getByTestId('hero-hud')).toBeVisible({ timeout: DOM_WAIT });
  await expect(page.getByTestId('crosshair')).toBeVisible({ timeout: DOM_WAIT });
  await expect(page.getByTestId('hero-hp')).toBeVisible({ timeout: DOM_WAIT });
  await expect(page.getByTestId('ab-Q')).toBeVisible({ timeout: DOM_WAIT });
  await expect(page.getByTestId('hero-core-bar')).toBeVisible({ timeout: DOM_WAIT });
  await expect(page.getByTestId('killfeed')).toBeAttached();
  await expect(page.getByTestId('minimap')).toHaveCount(0); // no minimap in hero mode (§11.5)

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
  await expect(page.getByTestId('topbar')).toBeVisible({ timeout: DOM_WAIT });
  await expect(page.getByTestId('hero-hud')).toHaveCount(0, { timeout: DOM_WAIT });
  expect(errors).toEqual([]);
});

test('P8-5: the DEF command wheel "Guards to core" issues the order', async ({ page }) => {
  const errors = trackErrors(page);
  await intoBattle(page, 32);
  await page.keyboard.press('KeyF');
  await inHeroMode(page);
  await expect(page.getByTestId('hero-hud')).toBeVisible({ timeout: DOM_WAIT });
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

import { expect, test, type Page } from '@playwright/test';

/** P7 commander UX (TECH_PLAN §17 P7-2, P7-3, P7-6). */

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

const phase = (page: Page) => page.evaluate(() => window.__siege?.state.hud?.phase ?? null);

/** Presses Ready if PREP is still running (PREP ends early when both players are ready). */
async function readyIfPrep(page: Page): Promise<void> {
  if ((await phase(page)) !== 'PREP') return;
  await page
    .getByTestId('ready-btn')
    .click({ timeout: 20_000 })
    .catch(() => undefined);
}

// Software WebGL renders ~2 frames/s in the container; every real click waits for a frame.
test.describe.configure({ timeout: 150_000 });

test('P7-2: DEF places an arrow tower in PREP', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/?dev=local&bot=easy&side=def&seed=21');
  await expect(page.getByTestId('def-panel')).toBeVisible({ timeout: 30_000 });
  expect(await phase(page)).toBe('PREP');
  // Frame the foregate (Z_FOREGATE) and place a tower there with the mouse.
  await page.evaluate(() => window.__siege!.setCam({ x: 166, z: 120, height: 45 }));
  await page.waitForTimeout(600);
  const gold0 = await page.evaluate(() => window.__siege!.state.hud!.gold);
  await page.getByTestId('build-arrowTower').click();
  const p = await page.evaluate(() => window.__siege!.toScreen(166.5, 0, 114.5));
  expect(p).not.toBeNull();
  await page.mouse.move(p!.x, p!.y);
  await page.waitForTimeout(200);
  await page.mouse.click(p!.x, p!.y);
  const placedIn = await page.waitForFunction(
    () =>
      [...window.__siege!.state.latest.values()].some(
        (e) => e.type === 'arrowTower' && e.side === 'DEF',
      ) && window.__siege!.state.hud!.phase,
    null,
    { timeout: 30_000 },
  );
  expect(await placedIn.jsonValue()).toBe('PREP');
  expect(await page.evaluate(() => window.__siege!.state.hud!.gold)).toBeLessThan(gold0);
  expect(errors).toEqual([]);
});

test('P7-3: ATT buys units and commands them directly (no human waves)', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/?dev=local&bot=easy&side=att&seed=22');
  await expect(page.getByTestId('att-panel')).toBeVisible({ timeout: 30_000 });
  // The wave UI is gone for humans (DECISIONS "No human waves").
  await expect(page.getByTestId('send-wave')).toHaveCount(0);
  await expect(page.getByTestId('route-R1')).toHaveCount(0);
  // Shift+click buys several at once.
  await page.getByTestId('buy-swordsman').click({ modifiers: ['Shift'] });
  await page.waitForFunction(() => window.__siege!.state.stagingUnits().length >= 4, null, {
    timeout: 30_000,
  });
  await readyIfPrep(page);
  // The easy bot may only be ready when PREP runs out (90 s), so allow the whole PREP.
  await page.waitForFunction(() => window.__siege?.state.hud?.phase === 'BATTLE', null, {
    timeout: 100_000,
  });
  const ids = await page.evaluate(() => window.__siege!.state.stagingUnits().map((u) => u.id));
  const x0 = await page.evaluate((id) => window.__siege!.state.latest.get(id)!.x, ids[0]!);
  const res = await page.evaluate(
    (unitIds) =>
      window.__siege!.commander()!.cmd({
        t: 'order',
        unitIds,
        kind: 'move',
        point: { x: 200, z: 128 },
      }),
    ids,
  );
  expect(res.ok).toBe(true);
  await page.waitForFunction(
    ([id, x]) => Math.abs(window.__siege!.state.latest.get(id)!.x - x) > 3,
    [ids[0]!, x0] as const,
    { timeout: 30_000 },
  );
  expect(errors).toEqual([]);
});

test('P7-6: surrender round → ROUND_END with the opponent point', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/?dev=local&bot=easy&side=att&seed=23');
  await readyIfPrep(page);
  // The easy bot may only be ready when PREP runs out (90 s), so allow the whole PREP.
  await page.waitForFunction(() => window.__siege?.state.hud?.phase === 'BATTLE', null, {
    timeout: 100_000,
  });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('esc-menu')).toBeVisible();
  await expect(page.getByTestId('surrender-match')).toBeDisabled(); // round 1
  await page.getByTestId('surrender-round').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('round-end')).toBeVisible({ timeout: 30_000 });
  // The overlay only renders in ROUND_END (6 s).
  const r = await page.evaluate(() => {
    const s = window.__siege!.state;
    return { score: s.hud!.score, me: s.hud!.me, end: s.roundLog[0] ?? null };
  });
  expect(r.end?.reason).toBe('surrender');
  expect(r.end?.winner).toBe(r.me === 0 ? 1 : 0);
  expect(r.score[r.me === 0 ? 1 : 0]).toBe(1);
  expect(r.score[r.me]).toBe(0);
  expect(errors).toEqual([]);
});

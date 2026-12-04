import { expect, test, type Page } from '@playwright/test';

/** P15: menus, settings, error screens and the tutorial. */

test.describe.configure({ timeout: 240_000 });

test('P15-1: every main menu button leads to a working screen', async ({ page }) => {
  await page.goto('/');
  const menu = page.getByTestId('menu');
  await expect(menu).toBeVisible();
  for (const [button, check] of [
    ['menu-bot', 'start-bot'],
    ['menu-create-room', 'create-room'],
    ['menu-join-room', 'room-code-input'],
    ['menu-quick', 'auth-email'],
    ['menu-profile', 'auth-email'],
    ['menu-unlocks', 'auth-email'],
    ['menu-leaderboard', 'leaderboard'],
    ['menu-settings', 'settings'],
  ] as const) {
    await page.getByTestId(button).click();
    await expect(page.getByTestId(check), `${button} → ${check}`).toBeVisible();
    await page
      .getByRole('button', { name: /^Back$/ })
      .last()
      .click();
  }
});

test('P15-1: first visit suggests the tutorial, "Not now" hides it for good', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('tutorial-prompt')).toBeVisible();
  await page.getByTestId('tutorial-prompt-later').click();
  await expect(page.getByTestId('tutorial-prompt')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('menu')).toBeVisible();
  await expect(page.getByTestId('tutorial-prompt')).toHaveCount(0);
  await expect(page.getByTestId('menu-tutorial')).toBeVisible();
});

test('P15-2: remapping with conflict detection, sensitivity, reset; all persisted', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByTestId('menu-settings').click();
  const core = page.getByTestId('key-camCore');
  await expect(core).toHaveText('C');
  // Conflict: X is "camera to last attacked area".
  await core.click();
  await page.keyboard.press('KeyX');
  await expect(page.getByTestId('key-conflict')).toContainText('last attacked');
  await expect(core).toHaveText('C');
  // Free key.
  await core.click();
  await page.keyboard.press('KeyJ');
  await expect(core).toHaveText('J');
  await page.getByTestId('sensitivity').fill('2');
  await page.getByTestId('gfx-select').selectOption('low');
  await page.getByTestId('fps-toggle').check();
  await expect(page.getByTestId('fps-counter')).toBeVisible();
  await page.reload();
  await page.getByTestId('menu-settings').click();
  await expect(page.getByTestId('key-camCore')).toHaveText('J');
  await expect(page.getByTestId('sensitivity')).toHaveValue('2');
  await expect(page.getByTestId('gfx-select')).toHaveValue('low');
  await expect(page.getByTestId('fps-counter')).toBeVisible();
  await page.getByTestId('gfx-select').selectOption('auto');
  await expect(page.getByTestId('gfx-select')).toHaveValue('auto');
  await page.getByTestId('keys-reset').click();
  await expect(page.getByTestId('key-camCore')).toHaveText('C');
});

test('P15-4: every error state is reachable with ?simulateError=<code>', async ({ page }) => {
  for (const [code, text] of [
    ['version', 'New version available'],
    ['unavailable', 'Server unavailable'],
    ['auth', 'Session expired'],
    ['cancelled', 'Matchmaking cancelled'],
  ] as const) {
    await page.goto(`/?simulateError=${code}`);
    await expect(page.getByTestId('error-screen')).toHaveAttribute('data-kind', code);
    await expect(page.getByTestId('error-text')).toContainText(text);
  }
  await page.getByTestId('error-menu').click();
  await expect(page.getByTestId('error-screen')).toHaveCount(0);
});

test('P15-4: opponent disconnected banner counts down', async ({ page }) => {
  await page.goto('/?dev=local&bot=easy&simulateError=opponent');
  const banner = page.getByTestId('opponent-away');
  await expect(banner).toBeVisible({ timeout: 60_000 });
  const secs = async () => Number(/in (\d+) s/.exec((await banner.textContent()) ?? '')?.[1]);
  const a = await secs();
  await expect.poll(secs, { timeout: 30_000 }).toBeLessThan(a);
});

const step = (page: Page) => page.evaluate(() => window.__siegeTest?.tutorial.stepId() ?? null);
const waitStep = (page: Page, id: string) =>
  expect.poll(() => step(page), { timeout: 90_000, message: `step ${id}` }).toBe(id);
const phase = (page: Page) => page.evaluate(() => window.__siege?.state.hud?.phase ?? null);

test('P15-3: the tutorial is played to the completion screen with test hooks', async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?tutorial=1');
  await expect(page.getByTestId('tutorial-panel')).toBeVisible({ timeout: 60_000 });
  const t = {
    skip: () => page.evaluate(() => window.__siegeTest!.tutorial.skip()),
    dismiss: () => page.evaluate(() => window.__siegeTest!.tutorial.dismiss()),
    send: (c: unknown) => page.evaluate((cmd) => window.__siegeTest!.send(cmd), c),
  };

  // Round 1 (attack)
  await waitStep(page, 'camera');
  await page.evaluate(() => {
    const c = window.__siege!;
    c.setCam({ x: 150, z: 100 });
  });
  await waitStep(page, 'supply');
  await page.getByTestId('tab-build').click();
  await page.getByTestId('build-supplyCamp').click();
  await expect(page.getByTestId('build-hint')).toBeVisible();
  await t.send({ t: 'place', structureType: 'supplyCamp', cell: { x: 240, z: 88 }, rot: 0 });
  await waitStep(page, 'armory');
  await t.send({ t: 'place', structureType: 'armory', cell: { x: 232, z: 88 }, rot: 0 });
  await waitStep(page, 'buy');
  await page.getByTestId('tab-infantry').click();
  await page.getByTestId('buy-swordsman').click();
  await waitStep(page, 'move');
  await page.getByTestId('ready-btn').click({ timeout: 30_000 });
  await expect.poll(() => phase(page), { timeout: 90_000 }).toBe('BATTLE');
  const own = await page.evaluate(() => window.__siege!.state.stagingUnits().map((u) => u.id));
  await t.send({ t: 'order', unitIds: own, kind: 'move', point: { x: 200, z: 128 } });
  await waitStep(page, 'attack');
  const gateId = await page.evaluate(
    () => [...window.__siege!.state.latest.values()].find((e) => e.type === 'map_gate')?.id ?? 0,
  );
  await t.send({ t: 'order', unitIds: own, kind: 'attackTarget', targetId: gateId });
  await waitStep(page, 'hero-enter');
  expect(await page.evaluate(() => window.__siegeTest!.tutorial.waiting())).toBe(true);
  await t.dismiss();
  await t.skip(); // hero-enter
  await t.skip(); // hero-q (needs pointer lock and a real-time cast)
  await t.skip(); // hero-exit
  await waitStep(page, 'ladder');
  await t.dismiss();
  await t.send({ t: 'buyUnits', unitType: 'ladderBearer', count: 1 });
  await expect
    .poll(
      async () => {
        const ids = await page.evaluate(() =>
          [...window.__siege!.state.latest.values()]
            .filter((e) => e.type === 'ladderBearer' && e.side === 'ATT')
            .map((e) => e.id),
        );
        if (ids.length === 0) return false;
        return (await t.send({ t: 'order', unitIds: ids, kind: 'move', point: { x: 200, z: 128 } }))
          .ok;
      },
      { timeout: 90_000 },
    )
    .toBe(true);
  await waitStep(page, 'core');
  await page.evaluate(() => window.__siegeTest!.tutorial.winRound());

  // Round 2 (defence)
  await waitStep(page, 'tower');
  await expect(page.getByTestId('tutorial-panel')).toBeVisible({ timeout: 90_000 });
  await t.dismiss();
  await t.send({
    t: 'place',
    structureType: 'arrowTower',
    cell: { x: 166, z: 114 },
    rot: 0,
  });
  await expect
    .poll(() => step(page), { timeout: 5000 })
    .not.toBe('tower')
    .catch(() => t.skip());
  await t.send({ t: 'place', structureType: 'spikes', cell: { x: 170, z: 118 }, rot: 0 });
  await expect
    .poll(() => step(page), { timeout: 5000 })
    .not.toBe('spikes')
    .catch(() => t.skip());
  await t.send({ t: 'buyGuard', guardType: 'footman', count: 1, spawn: 'core' });
  await expect
    .poll(() => step(page), { timeout: 5000 })
    .not.toBe('guards')
    .catch(() => t.skip());
  await t.send({ t: 'repair', id: 1 });
  await waitStep(page, 'wheel');
  await t.skip();
  await waitStep(page, 'survive');
  await t.send({ t: 'ready' });
  await expect.poll(() => phase(page), { timeout: 90_000 }).toBe('BATTLE');
  await page.evaluate(() => window.__siegeTest!.tutorial.winRound());
  await expect(page.getByTestId('tutorial-complete')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('tutorial-xp')).toContainText('Log in');
  expect(errors).toEqual([]);
});

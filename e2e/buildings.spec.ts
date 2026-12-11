import { expect, test, type Page } from '@playwright/test';

/** v1.1 C4: ATT Build tab and placement (C4-1), production selection and queue (C4-2). */

const errorsOf = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};
const hud = (page: Page) => page.evaluate(() => window.__siege!.state.hud!);
const count = (page: Page, type: string) =>
  page.evaluate(
    (t) => [...window.__siege!.state.latest.values()].filter((e) => e.type === t).length,
    type,
  );

test.describe.configure({ timeout: 180_000 });

test('C4-1: ATT places a Supply Camp in PREP from the Build tab', async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto('/?dev=local&bot=easy&side=att&seed=31');
  await expect(page.getByTestId('att-panel')).toBeVisible({ timeout: 30_000 });
  expect((await hud(page)).phase).toBe('PREP');
  // Locked unit buttons name the building they need.
  await page.getByTestId('tab-armory').click();
  await expect(page.getByTestId('buy-shieldbearer')).toBeDisabled();
  await expect(page.getByTestId('buy-shieldbearer')).toHaveAttribute('title', /Armory/);
  const gold0 = (await hud(page)).gold;
  await page.getByTestId('tab-build').click();
  await page.evaluate(() => window.__siege!.setCam({ x: 242, z: 92, height: 45 }));
  await page.waitForTimeout(600);
  await page.getByTestId('build-supplyCamp').click();
  await expect(page.getByTestId('build-hint')).toBeVisible();
  const p = await page.evaluate(() => window.__siege!.toScreen(242, 0, 90));
  expect(p).not.toBeNull();
  await page.mouse.move(p!.x, p!.y);
  await page.waitForTimeout(300);
  await page.mouse.click(p!.x, p!.y);
  await expect.poll(() => count(page, 'supplyCamp'), { timeout: 30_000 }).toBe(1);
  expect((await hud(page)).gold).toBeLessThan(gold0);
  // Finished at once in PREP: it shows in the tech row only for production buildings, income grows.
  await expect.poll(async () => (await hud(page)).income, { timeout: 15_000 }).toBeGreaterThan(2);
  expect(errors).toEqual([]);
});

test('C4-2: a unit bought without gold is queued and spawns when gold arrives', async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.goto('/?dev=local&bot=easy&side=att&seed=32');
  await expect(page.getByTestId('att-panel')).toBeVisible({ timeout: 30_000 });
  const send = (c: unknown) => page.evaluate((cmd) => window.__siege!.commander()!.cmd(cmd), c);
  // Spend almost everything (single buys: nothing is queued while gold lasts).
  const cost = 30;
  for (let i = 0; i < 40; i++) {
    if ((await hud(page)).gold < cost) break;
    await send({ t: 'buyUnits', unitType: 'swordsman', count: 1 });
  }
  const before = await page.evaluate(() => window.__siege!.state.stagingUnits().length);
  await expect(page.getByTestId('queued')).toContainText('Queued: 0');
  await page.getByTestId('buy-swordsman').click();
  await page.getByTestId('buy-swordsman').click();
  await expect(page.getByTestId('queued')).toContainText('Queued: 2', { timeout: 15_000 });
  await expect(page.getByTestId('queue-swordsman')).toBeVisible();
  // Select the War Camp: unit buttons and its queue.
  const wc = await page.evaluate(() =>
    [...window.__siege!.state.latest.values()].find((e) => e.type === 'warCamp')!,
  );
  await page.evaluate(({ x, z }) => window.__siege!.setCam({ x, z, height: 40 }), wc);
  await page.waitForTimeout(600);
  const p = await page.evaluate(({ x, z }) => window.__siege!.toScreen(x, 2, z), wc);
  await page.mouse.click(p!.x, p!.y);
  await expect(page.getByTestId('selbuy-swordsman')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('selbuy-ram')).toHaveCount(0);
  // Right-click on the queue icon cancels one item.
  await page.getByTestId('queue-swordsman').first().click({ button: 'right' });
  await expect(page.getByTestId('queued')).toContainText('Queued: 1', { timeout: 15_000 });
  // Gold arrives (passive income): the queue drains and the units spawn.
  await expect(page.getByTestId('queued')).toContainText('Queued: 0', { timeout: 120_000 });
  const after = await page.evaluate(() => window.__siege!.state.stagingUnits().length);
  expect(after).toBeGreaterThan(before);
  expect(errors).toEqual([]);
});

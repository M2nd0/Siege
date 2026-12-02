import { expect, test } from '@playwright/test';

/** P14: volumes persist, and a real bot match plays music and positional sounds within limits. */
test('menu: audio volumes are set and persist after reload', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('audio-settings').locator('summary').click();
  const master = page.getByTestId('volume-master');
  await master.fill('0.3');
  await page.reload();
  await page.getByTestId('audio-settings').locator('summary').click();
  await expect(page.getByTestId('volume-master')).toHaveValue('0.3');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('siege.audio') ?? '{}'));
  expect(stored.master).toBe(0.3);
});

test('local match: music follows the phases and combat sounds play', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?dev=local&bot=medium&autopilot=hard&side=def&fast=1&seed=5');
  await page.waitForFunction(
    () => {
      const a = window.__siege?.audio();
      return !!a && a.log.includes('music:battle') && a.stats.played > 15;
    },
    null,
    { timeout: 200_000 },
  );
  const a = await page.evaluate(() => window.__siege!.audio());
  console.log(`AUDIO ${JSON.stringify(a.stats)} cues=${[...new Set(a.log)].join(',')}`);
  expect(a.log).toContain('music:prep');
  expect(a.stats.voices).toBeLessThanOrEqual(32);
  expect(a.stats.played).toBeGreaterThan(15);
  // Nodes of finished voices are released again (no growth beyond the live voices and music).
  expect(a.stats.created - a.stats.released).toBeLessThanOrEqual(3 * 32 + 2 * 3);
  expect(errors).toEqual([]);
});

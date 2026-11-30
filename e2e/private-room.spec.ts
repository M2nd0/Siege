import { expect, test } from '@playwright/test';

/**
 * P9-4 / P9-5: online play against the Worker (`wrangler dev`, started by the Playwright config).
 * Two browser contexts are two guests (separate localStorage → separate guest ids).
 */
test('private room: create, join by code, both reach PREP', async ({ browser }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  for (const p of [a, b]) {
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
  }

  await a.goto('/');
  await a.getByTestId('menu-create-room').click();
  await a.getByTestId('create-room').click();
  await expect(a.getByTestId('room-code')).toBeVisible({ timeout: 30_000 });
  const code = (await a.getByTestId('room-code').textContent())!.trim();
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);

  await b.goto('/');
  await b.getByTestId('menu-join-room').click();
  await b.getByTestId('room-code-input').fill(code.toLowerCase());
  await b.getByTestId('join-room').click();

  await expect(a.getByTestId('match-phase')).toHaveText(/PREP/, { timeout: 60_000 });
  await expect(b.getByTestId('match-phase')).toHaveText(/PREP/, { timeout: 60_000 });
  await expect(a.getByTestId('waiting-room')).toHaveCount(0);
  expect(errors.filter((e) => !e.includes('WebGL') && !e.includes('GPU'))).toEqual([]);
});

test('online bot match runs on the server, not in the client', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.getByTestId('menu-bot').click();
  await page.getByTestId('start-bot').click();
  await expect(page.getByTestId('match-phase')).toHaveText(/PREP/, { timeout: 60_000 });
  expect(page.workers()).toHaveLength(0);
  await page.waitForFunction(() => (window.__siege?.state.snapshots ?? 0) > 5);
});

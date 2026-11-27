import { expect, test } from '@playwright/test';

test('loads without console errors and shows the main menu', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');
  await expect(page.getByTestId('main-menu')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'SIEGE' })).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(1);
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test('shows the desktop-only gate below 1280 px', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/');
  await expect(page.getByTestId('desktop-gate')).toHaveText(
    'SIEGE requires a PC with mouse and keyboard',
  );
  await expect(page.locator('canvas')).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByTestId('main-menu')).toBeVisible();
});

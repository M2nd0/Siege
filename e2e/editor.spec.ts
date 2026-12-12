import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });

test('map editor paints, undoes and offers playtest', async ({ page }) => {
  await page.goto('/editor');
  await expect(page.getByTestId('map-editor')).toBeVisible();
  const canvas = page.getByTestId('editor-canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const b = box!;
  await page.mouse.move(b.x + b.width * 0.4, b.y + b.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.45, b.y + b.height * 0.45, { steps: 5 });
  await page.mouse.up();
  const undo = page.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(page.getByRole('button', { name: 'Playtest' })).toBeEnabled();
});

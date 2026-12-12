import { expect, test } from '@playwright/test';

/**
 * P12-2b: `?dev=gallery` shows every built model (TECH_PLAN §14.3). The full grid is saved to
 * e2e/artifacts/gallery.png. `GALLERY_QUERY=id=hero.knight&angle=0.6 GALLERY_OUT=name` saves a
 * single close-up to e2e/artifacts/<name>.png (manual inspection of one model).
 */
const extra = process.env.GALLERY_QUERY;
const out = process.env.GALLERY_OUT ?? 'gallery-view';

test.use({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });

test('gallery shows every model', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  const manifest = await (await page.request.get('/assets/manifest.json')).json();
  const ids = Object.keys(manifest.models);
  expect(ids.length).toBeGreaterThanOrEqual(50);
  await page.goto(`/?dev=gallery&angle=0.7&${extra ?? ''}`);
  await page.waitForFunction(
    () => {
      const g = (window as unknown as { __gallery?: { ready: boolean; error?: string } }).__gallery;
      return !!g && (g.ready || !!g.error);
    },
    undefined,
    { timeout: 200_000 },
  );
  const state = await page.evaluate(
    () => (window as unknown as { __gallery: { count: number; error?: string } }).__gallery,
  );
  expect(state.error).toBeUndefined();
  await page.waitForTimeout(500);
  const file = extra ? `e2e/artifacts/${out}.png` : 'e2e/artifacts/gallery.png';
  await page.screenshot({ path: file });
  if (!extra) expect(state.count).toBe(ids.length);
  expect(errors).toEqual([]);
});

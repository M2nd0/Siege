import { expect, test, type Page } from '@playwright/test';

/**
 * UNIT_CONTROL v1.2 §5 / §10: selection, control groups, select idle, Move / Fight / line-drag.
 * Software WebGL runs ~2 frames/s, so every wait is on state, never on a sleep; timing flakes
 * are logged in docs/PROGRESS.md, not hidden with longer sleeps.
 */
test.describe.configure({ timeout: 180_000 });

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

interface U {
  id: number;
  type: string;
  x: number;
  z: number;
  sx: number;
  sy: number;
}

/** ATT match in BATTLE with a few bought units, camera over them. */
async function setup(page: Page, seed: number): Promise<void> {
  await page.goto(`/?dev=local&bot=easy&side=att&seed=${seed}`);
  await expect(page.getByTestId('att-panel')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('buy-swordsman').click({ modifiers: ['Shift'] });
  await page.getByTestId('buy-archer').click({ modifiers: ['Shift'] });
  await page.waitForFunction(() => window.__siege!.state.stagingUnits().length >= 6, null, {
    timeout: 30_000,
  });
  if ((await page.evaluate(() => window.__siege!.state.hud!.phase)) === 'PREP')
    await page
      .getByTestId('ready-btn')
      .click({ timeout: 20_000 })
      .catch(() => undefined);
  await page.waitForFunction(() => window.__siege?.state.hud?.phase === 'BATTLE', null, {
    timeout: 60_000,
  });
  // Frame the staged units.
  const c = await page.evaluate(() => {
    const us = window
      .__siege!.state.stagingUnits()
      .map((u) => window.__siege!.state.latest.get(u.id)!);
    return {
      x: us.reduce((a, u) => a + u.x, 0) / us.length,
      z: us.reduce((a, u) => a + u.z, 0) / us.length,
    };
  });
  await page.evaluate((p) => window.__siege!.setCam({ x: p.x, z: p.z, height: 28 }), c);
  await page.waitForFunction(
    () => {
      const w = window.__siege!;
      return w.state.stagingUnits().every((u) => {
        const e = w.state.latest.get(u.id)!;
        const p = w.toScreen(e.x, 1, e.z);
        return !!p && p.x > 40 && p.x < 1400 && p.y > 80 && p.y < 650;
      });
    },
    null,
    { timeout: 30_000 },
  );
}

async function units(page: Page): Promise<U[]> {
  return page.evaluate(() =>
    window.__siege!.state.stagingUnits().map((s) => {
      const e = window.__siege!.state.latest.get(s.id)!;
      const p = window.__siege!.toScreen(e.x, 1, e.z)!;
      return { id: e.id, type: e.type, x: e.x, z: e.z, sx: p.x, sy: p.y };
    }),
  );
}

const sel = (page: Page): Promise<number[]> =>
  page.evaluate(() => [...window.__siege!.commander()!.selection].sort((a, b) => a - b));

/** Left-drag a screen box with real mouse events. */
async function dragBox(
  page: Page,
  a: { x: number; y: number },
  b: { x: number; y: number },
  mod?: 'Shift' | 'Control',
): Promise<void> {
  if (mod) await page.keyboard.down(mod);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 2 });
  await page.mouse.move(b.x, b.y, { steps: 2 });
  await page.mouse.up();
  if (mod) await page.keyboard.up(mod);
}

const boxAround = (us: U[], pad = 6) => ({
  a: { x: Math.min(...us.map((u) => u.sx)) - pad, y: Math.min(...us.map((u) => u.sy)) - pad },
  b: { x: Math.max(...us.map((u) => u.sx)) + pad, y: Math.max(...us.map((u) => u.sy)) + pad },
});

const inBox = (u: U, r: { a: { x: number; y: number }; b: { x: number; y: number } }): boolean =>
  u.sx >= r.a.x && u.sx <= r.b.x && u.sy >= r.a.y && u.sy <= r.b.y;

test('U5-1: box select, Shift adds, Ctrl removes, double-click selects the type', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await setup(page, 31);
  const us = await units(page);
  expect(us.length).toBeGreaterThanOrEqual(6);

  // Box over everything selects every own unit; the panel lists the types with counts.
  const all = boxAround(us);
  await dragBox(page, all.a, all.b);
  expect(await sel(page)).toEqual(us.map((u) => u.id).sort((a, b) => a - b));
  await expect(page.getByTestId('selection-panel')).toBeVisible();
  await expect(page.getByTestId('sel-type-swordsman')).toBeVisible();
  await expect(page.getByTestId('sel-type-archer')).toBeVisible();

  // Empty ground click clears.
  await page.mouse.click(60, 120);
  expect(await sel(page)).toEqual([]);

  // A small box selects exactly the units whose projected position lies inside it.
  const leftHalf = [...us].sort((p, q) => p.sx - q.sx).slice(0, Math.ceil(us.length / 2));
  const half = boxAround(leftHalf, 2);
  await dragBox(page, half.a, half.b);
  expect(await sel(page)).toEqual(
    us
      .filter((u) => inBox(u, half))
      .map((u) => u.id)
      .sort((a, b) => a - b),
  );

  // Shift + box adds the rest; Ctrl + box removes them again.
  await dragBox(page, all.a, all.b, 'Shift');
  expect(await sel(page)).toEqual(us.map((u) => u.id).sort((a, b) => a - b));
  await dragBox(page, half.a, half.b, 'Control');
  expect(await sel(page)).toEqual(
    us
      .filter((u) => !inBox(u, half))
      .map((u) => u.id)
      .sort((a, b) => a - b),
  );

  // Double-click an archer: every archer on screen, nothing else.
  await page.mouse.click(60, 120);
  const archer = us.find((u) => u.type === 'archer')!;
  await page.mouse.dblclick(archer.sx, archer.sy);
  const picked = await sel(page);
  const types = await page.evaluate(
    (ids) => ids.map((id) => window.__siege!.state.latest.get(id)!.type),
    picked,
  );
  expect(picked.length).toBeGreaterThan(0);
  expect(new Set(types)).toEqual(new Set(['archer']));
  expect(errors).toEqual([]);
});

test('U5-2: control groups and select idle', async ({ page }) => {
  const errors = trackErrors(page);
  await setup(page, 32);
  const us = await units(page);
  const all = boxAround(us);
  await dragBox(page, all.a, all.b);
  const ids = us.map((u) => u.id).sort((a, b) => a - b);

  // Ctrl+1 assigns, clearing the selection and pressing 1 recalls it.
  await page.keyboard.press('Control+Digit1');
  await page.mouse.click(60, 120);
  expect(await sel(page)).toEqual([]);
  await page.keyboard.press('Digit1');
  expect(await sel(page)).toEqual(ids);

  // Shift+2 adds the current selection to group 2; Ctrl+0 works too (groups 0-9).
  await page.keyboard.press('Shift+Digit2');
  await page.keyboard.press('Control+Digit0');
  await page.mouse.click(60, 120);
  await page.keyboard.press('Digit2');
  expect(await sel(page)).toEqual(ids);
  await page.mouse.click(60, 120);
  await page.keyboard.press('Digit0');
  expect(await sel(page)).toEqual(ids);

  // Send one unit away; Select idle (.) takes the others only.
  const mover = us[0]!;
  const res = await page.evaluate(
    (id) =>
      window.__siege!.commander()!.cmd({
        t: 'order',
        unitIds: [id],
        kind: 'move',
        point: { x: 200, z: 128 },
      }),
    mover.id,
  );
  expect(res.ok).toBe(true);
  await page.waitForFunction(
    (id) => {
      const e = window.__siege!.state.latest.get(id) as unknown as { ord?: unknown };
      return !!e.ord;
    },
    mover.id,
    { timeout: 30_000 },
  );
  await page.mouse.click(60, 120);
  await page.keyboard.press('Period');
  expect(await sel(page)).toEqual(ids.filter((id) => id !== mover.id));

  // Ctrl+A selects the whole army, the mover included.
  await page.mouse.click(60, 120);
  await page.keyboard.press('Control+KeyA');
  expect(await sel(page)).toEqual(ids);
  expect(errors).toEqual([]);
});

test('U5-3: right-click Move, A + click Fight, right-drag line formation, reject reason', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await setup(page, 33);
  const us = await units(page);
  const all = boxAround(us);
  await dragBox(page, all.a, all.b);
  const ids = us.map((u) => u.id);
  const ordKind = (id: number): Promise<number | null> =>
    page.evaluate((i) => {
      const e = window.__siege!.state.latest.get(i) as unknown as { ord?: { kind: number } };
      return e.ord?.kind ?? null;
    }, id);
  const cx = us.reduce((a, u) => a + u.x, 0) / us.length;
  const cz = us.reduce((a, u) => a + u.z, 0) / us.length;
  // Ground spots around the group that are on screen and clear of the HUD (the camera yaw
  // decides which world direction is "up", so candidates are filtered by their projection).
  const spots = await page.evaluate(
    ([x, z]) => {
      const out: { x: number; y: number }[] = [];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const p = window.__siege!.toScreen(x! + Math.cos(a) * 10, 0, z! + Math.sin(a) * 10);
        if (p && p.x > 60 && p.x < 1380 && p.y > 110 && p.y < 560) out.push(p);
      }
      return out;
    },
    [cx, cz],
  );
  expect(spots.length).toBeGreaterThanOrEqual(4);
  // Spread the picks around the ring: Move, Fight and the two ends of the line.
  const pick = (i: number) => spots[Math.floor((i * spots.length) / 4)]!;

  // RMB on the ground = Move (order code 1); the units move and the panel says so.
  const p1 = pick(0);
  await page.mouse.click(p1.x, p1.y, { button: 'right' });
  await page.waitForFunction(
    (id) => !!(window.__siege!.state.latest.get(id) as never as { ord?: unknown }).ord,
    ids[0]!,
    {
      timeout: 30_000,
    },
  );
  expect(await ordKind(ids[0]!)).toBe(1);
  await expect(page.getByTestId('sel-orders')).not.toHaveText('Idle');
  expect(await page.evaluate(() => window.__siege!.commander()!.mode.k)).toBe('none');

  // A, then LMB on the ground = Fight (order code 2); the panel button shows the real key.
  await expect(page.getByTestId('order-attackMove')).toContainText('(A)');
  await page.keyboard.press('KeyA');
  expect(await page.evaluate(() => window.__siege!.commander()!.mode.k)).toBe('attackMove');
  const p2 = pick(1);
  await page.mouse.click(p2.x, p2.y);
  await page.waitForFunction(
    (id) =>
      (window.__siege!.state.latest.get(id) as never as { ord?: { kind: number } }).ord?.kind === 2,
    ids[0]!,
    { timeout: 30_000 },
  );
  expect(await page.evaluate(() => window.__siege!.commander()!.mode.k)).toBe('none');

  // RMB drag = line: the ghost shows one slot per selected unit while dragging, and V cycles it.
  const a = pick(2);
  const b = pick(3);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 2 });
  await page.mouse.move(b.x, b.y, { steps: 2 });
  await page.waitForFunction(() => !!window.__siege!.commander()!.lineDrag, null, {
    timeout: 15_000,
  });
  const ghost = await page.evaluate(
    () => window.__siege!.commander()!.formationGhost()!.slots.length,
  );
  expect(ghost).toBe(ids.length);
  await page.keyboard.press('KeyV');
  expect(await page.evaluate(() => window.__siege!.commander()!.preset)).toBe('column');
  await page.keyboard.press('KeyV');
  await page.keyboard.press('KeyV');
  expect(await page.evaluate(() => window.__siege!.commander()!.preset)).toBe('line');
  await page.mouse.up({ button: 'right' });
  expect(await page.evaluate(() => window.__siege!.commander()!.lineDrag)).toBeNull();
  await page.waitForFunction(
    (id) =>
      (window.__siege!.state.latest.get(id) as never as { ord?: { kind: number } }).ord?.kind === 1,
    ids[0]!,
    { timeout: 30_000 },
  );

  // A rejected command shows its reason in the status line (toast).
  await page.evaluate(() =>
    window
      .__siege!.commander()!
      .cmd({ t: 'order', unitIds: [], kind: 'move', point: { x: 1, z: 1 } }),
  );
  const toasts = await page.evaluate(() => window.__siege!.commander()!.toasts.map((t) => t.text));
  expect(toasts.join('|')).toContain('cannot take orders');
  expect(errors).toEqual([]);
});

test('U5-4/6: Move, Fight and a line drag show markers and order lines; panel text and movement follow', async ({
  page,
}) => {
  const errors = trackErrors(page);
  await setup(page, 34);
  const us = await units(page);
  await dragBox(page, boxAround(us).a, boxAround(us).b);
  const ids = us.map((u) => u.id);
  const cx = us.reduce((a, u) => a + u.x, 0) / us.length;
  const cz = us.reduce((a, u) => a + u.z, 0) / us.length;
  const spots = await page.evaluate(
    ([x, z]) => {
      const out: { x: number; y: number }[] = [];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const p = window.__siege!.toScreen(x! + Math.cos(a) * 10, 0, z! + Math.sin(a) * 10);
        if (p && p.x > 60 && p.x < 1380 && p.y > 110 && p.y < 560) out.push(p);
      }
      return out;
    },
    [cx, cz],
  );
  expect(spots.length).toBeGreaterThanOrEqual(4);
  const pick = (i: number) => spots[Math.floor((i * spots.length) / 4)]!;
  const fb = () => page.evaluate(() => window.__siege!.feedback());
  const posOf = (id: number) =>
    page.evaluate((i) => {
      const e = window.__siege!.state.latest.get(i)!;
      return { x: e.x, z: e.z };
    }, id);
  const before = await posOf(ids[0]!);

  // Move (RMB), queued Move (Shift+RMB), queued Fight (A, Shift+LMB), queued line (Shift+RMB drag).
  await page.mouse.click(pick(0).x, pick(0).y, { button: 'right' });
  await page.keyboard.down('Shift');
  await page.mouse.click(pick(1).x, pick(1).y, { button: 'right' });
  await page.keyboard.press('KeyA');
  await page.mouse.click(pick(2).x, pick(2).y);
  const a = pick(2);
  const b = pick(3);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.up({ button: 'right' });
  await page.keyboard.up('Shift');

  // K1: a marker per order, coloured by kind (none grey: nothing was rejected).
  const kinds = (await fb()).markers.map((m) => m.kind);
  expect(kinds).toEqual(expect.arrayContaining(['move', 'fight']));
  expect((await fb()).markers.every((m) => !m.grey)).toBe(true);
  // K2: order lines are drawn through the queue.
  await page.waitForFunction(() => window.__siege!.feedback().lineSegs >= 2, null, {
    timeout: 30_000,
  });
  // K8: the panel states what the group is doing.
  await expect(page.getByTestId('sel-orders')).toHaveText(/Moving|Fighting|Waiting for path/);
  // The selected units actually moved in the next snapshots.
  await page.waitForFunction(
    (p) => {
      const e = window.__siege!.state.latest.get(p.id)!;
      return Math.hypot(e.x - p.x, e.z - p.z) > 1;
    },
    { id: ids[0]!, ...before },
    { timeout: 60_000 },
  );

  // K4: Alt shows every health bar.
  await page.keyboard.down('Alt');
  await page.waitForFunction((n) => window.__siege!.feedback().bars >= n, ids.length, {
    timeout: 30_000,
  });
  await page.keyboard.up('Alt');

  // D1: F3 opens the debug overlay in a local match.
  await page.keyboard.press('F3');
  await expect(page.getByTestId('unit-debug')).toBeVisible();
  await page.keyboard.press('F3');
  expect(errors).toEqual([]);
});

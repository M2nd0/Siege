import { TICK_DT } from '../time';
import type { StructureEntity, UnitEntity } from '../world/entities';
import { runScenario, type RunData, type Scenario, type ScenarioCtx, type Verdict } from './runner';

/** Flat test arena (x 176..250, z 150..210); every scenario clears it first. */
const ARENA = { x0: 176, z0: 150, x1: 250, z1: 210 };
const WIN = { x0: 176, z0: 150, x1: 250, z1: 210, step: 1 };
const SPEED = 3.2;

function arena(ctx: ScenarioCtx): void {
  ctx.flatten(ARENA.x0, ARENA.z0, ARENA.x1, ARENA.z1);
}

function check(cond: boolean, text: string, out: string[]): boolean {
  out.push(`${cond ? '[ok]  ' : '[FAIL]'} ${text}`);
  return cond;
}

/** Largest pair overlap (fraction of the smaller radius) among resting units. */
export function restOverlap(units: readonly UnitEntity[]): number {
  let worst = 0;
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      const a = units[i]!;
      const b = units[j]!;
      if (!a.alive || !b.alive) continue;
      const d = Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
      worst = Math.max(worst, (a.radius + b.radius - d) / Math.min(a.radius, b.radius));
    }
  }
  return Math.max(0, worst);
}

const dist = (u: UnitEntity, x: number, z: number): number => Math.hypot(u.pos.x - x, u.pos.z - z);
const allIdle = (units: readonly UnitEntity[]): boolean =>
  units.every((u) => !u.alive || (u.move.mode === 'idle' && u.orders.length === 0));

function finish(checks: string[]): Verdict {
  return { pass: checks.every((c) => c.startsWith('[ok]')), checks };
}

/** Time (s) the last unit reported idle, or Infinity when some never did. */
function lastIdle(units: readonly UnitEntity[], run: RunData): number {
  let t = 0;
  for (const u of units) {
    const k = run.idleTick.get(u.id);
    if (k === undefined) return Infinity;
    t = Math.max(t, k * TICK_DT);
  }
  return t;
}

const noViolations = (run: RunData, checks: string[]): boolean =>
  check(run.violations.length === 0, `no invariant violations (${run.violations.length})`, checks);

// ---------------------------------------------------------------- S1
let s1Units: UnitEntity[] = [];
const S1: Scenario = {
  id: 'S1',
  title: '40 units, Move 60 m over open ground',
  maxSeconds: 60,
  window: WIN,
  criteria: 'all arrive; time <= 1.15 x dist/slowestSpeed + 2 s; overlap at rest <= 20 % radius',
  setup(ctx) {
    arena(ctx);
    s1Units = ctx.spawn(40, 236, 170, { cols: 8, spacing: 1.2 });
    ctx.move(s1Units, 180, 174);
  },
  done: () => allIdle(s1Units),
  evaluate(ctx, run) {
    const c: string[] = [];
    const tx = 180;
    const tz = 174;
    const cx = s1Units.reduce((a, u) => a + u.pos.x, 0) / s1Units.length;
    const startDist = 236 + 4.2 - tx;
    const limit = (1.15 * startDist) / SPEED + 2;
    const t = lastIdle(s1Units, run);
    ctx.metrics['centroid x'] = cx;
    ctx.metrics['limit s'] = limit;
    ctx.metrics['last arrival s'] = t;
    check(
      s1Units.every((u) => dist(u, tx, tz) < 6),
      'all units within 6 m of the target',
      c,
    );
    check(t <= limit, `last arrival ${t.toFixed(1)} s <= ${limit.toFixed(1)} s`, c);
    const o = restOverlap(s1Units);
    ctx.metrics['rest overlap'] = o;
    check(o <= 0.2, `rest overlap ${(o * 100).toFixed(0)} % <= 20 %`, c);
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S2
let s2Units: UnitEntity[] = [];
const S2_WALL = { x0: 210, x1: 212, gz0: 178, gz1: 181 };
const S2: Scenario = {
  id: 'S2',
  title: '30 units through one 3 m gate',
  maxSeconds: 80,
  window: WIN,
  criteria: 'all pass; throughput >= 1.5 units/s; no blocked; max wait <= 25 s',
  setup(ctx) {
    arena(ctx);
    ctx.setBlocked(S2_WALL.x0, ARENA.z0, S2_WALL.x1, S2_WALL.gz0, true);
    ctx.setBlocked(S2_WALL.x0, S2_WALL.gz1, S2_WALL.x1, ARENA.z1, true);
    s2Units = ctx.spawn(30, 222, 174, { cols: 6, spacing: 1.2 });
    ctx.move(s2Units, 190, 180);
  },
  onTick(ctx, t) {
    const seen = (ctx.data['pass'] ??= new Map<number, number>()) as Map<number, number>;
    for (const u of s2Units) if (!seen.has(u.id) && u.pos.x < S2_WALL.x0) seen.set(u.id, t);
  },
  done: () => allIdle(s2Units),
  evaluate(ctx, run) {
    const c: string[] = [];
    const seen = (ctx.data['pass'] ?? new Map<number, number>()) as Map<number, number>;
    const ts = [...seen.values()].sort((a, b) => a - b);
    const span = ts.length > 1 ? (ts[ts.length - 1]! - ts[0]!) * TICK_DT : 0;
    const through = span > 0 ? (ts.length - 1) / span : 0;
    const maxWait = Math.max(0, ...ts) * TICK_DT;
    ctx.metrics['passed'] = ts.length;
    ctx.metrics['throughput u/s'] = through;
    ctx.metrics['max wait s'] = maxWait;
    check(ts.length === s2Units.length, `all passed (${ts.length}/${s2Units.length})`, c);
    check(through >= 1.5, `throughput ${through.toFixed(2)} u/s >= 1.5`, c);
    check(run.stuck.length === 0, `no blocked events (${run.stuck.length})`, c);
    check(maxWait <= 25, `max wait ${maxWait.toFixed(1)} s <= 25 s`, c);
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S3
let s3A: UnitEntity[] = [];
let s3B: UnitEntity[] = [];
const S3: Scenario = {
  id: 'S3',
  title: 'two groups of 20 swap sides in a 12 m corridor',
  maxSeconds: 90,
  window: WIN,
  criteria: 'both finish <= 2 x straight time; no deadlock; <= 2 blocked events',
  setup(ctx) {
    arena(ctx);
    // Corridor x 200..212, 6 m wide (z 177..183); walls above and below.
    ctx.setBlocked(200, ARENA.z0, 212, 177, true);
    ctx.setBlocked(200, 183, 212, ARENA.z1, true);
    s3A = ctx.spawn(20, 186, 176, { cols: 5, spacing: 1.2 });
    s3B = ctx.spawn(20, 220, 176, { cols: 5, spacing: 1.2 });
    ctx.move(s3A, 226, 180);
    ctx.move(s3B, 188, 180);
  },
  done: () => allIdle(s3A) && allIdle(s3B),
  evaluate(ctx, run) {
    const c: string[] = [];
    const straight = (226 - 188) / SPEED;
    const ta = lastIdle(s3A, run);
    const tb = lastIdle(s3B, run);
    ctx.metrics['straight s'] = straight;
    ctx.metrics['A finish s'] = ta;
    ctx.metrics['B finish s'] = tb;
    check(ta <= 2 * straight, `group A ${ta.toFixed(1)} s <= ${(2 * straight).toFixed(1)} s`, c);
    check(tb <= 2 * straight, `group B ${tb.toFixed(1)} s <= ${(2 * straight).toFixed(1)} s`, c);
    check(run.stuck.length <= 2, `blocked events ${run.stuck.length} <= 2`, c);
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S4
let s4Units: UnitEntity[] = [];
const S4: Scenario = {
  id: 'S4',
  title: 'target point inside a wall',
  maxSeconds: 40,
  window: WIN,
  criteria: 'order flagged approx; units end <= 6 m from the point; done <= 1.2 x expected',
  setup(ctx) {
    arena(ctx);
    ctx.setBlocked(210, 175, 216, 181, true);
    s4Units = ctx.spawn(12, 236, 174, { cols: 4, spacing: 1.2 });
    ctx.move(s4Units, 213, 178);
  },
  done: () => allIdle(s4Units),
  evaluate(ctx, run) {
    const c: string[] = [];
    const expected = Math.hypot(236 + 2 - 213, 178 - 175.5) / SPEED + 2;
    const t = lastIdle(s4Units, run);
    const worst = Math.max(...s4Units.map((u) => dist(u, 213, 178)));
    ctx.metrics['expected s'] = expected;
    ctx.metrics['done s'] = t;
    ctx.metrics['max distance m'] = worst;
    check(worst <= 6, `units end <= 6 m from the point (worst ${worst.toFixed(1)} m)`, c);
    check(t <= 1.2 * expected, `done ${t.toFixed(1)} s <= ${(1.2 * expected).toFixed(1)} s`, c);
    check(
      s4Units.every((u) => u.move.approx === true),
      'order flagged approx',
      c,
    );
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S5
let s5Units: UnitEntity[] = [];
const S5: Scenario = {
  id: 'S5',
  title: 'gate closes mid-path',
  maxSeconds: 60,
  window: WIN,
  criteria: 're-path within 10 ticks of the change; all arrive (or end blocked)',
  setup(ctx) {
    arena(ctx);
    ctx.setBlocked(210, ARENA.z0, 212, 178, true);
    ctx.setBlocked(210, 181, 212, 196, true);
    ctx.setBlocked(210, 199, 212, ARENA.z1, true);
    s5Units = ctx.spawn(12, 232, 176, { cols: 4, spacing: 1.2 });
    ctx.move(s5Units, 190, 180);
  },
  onTick(ctx, t) {
    if (t === 40) {
      ctx.setBlocked(210, 178, 212, 181, true);
      ctx.metrics['change tick'] = ctx.world.tick;
    }
  },
  done: (ctx) => ctx.tick > 60 && allIdle(s5Units),
  evaluate(ctx, run) {
    const c: string[] = [];
    const lat = ctx.world.moveStats?.repathLatencyTicks;
    if (lat !== undefined) ctx.metrics['re-path latency ticks'] = lat;
    const arrived = s5Units.filter((u) => dist(u, 190, 180) < 6).length;
    ctx.metrics['arrived'] = arrived;
    check(
      arrived + run.stuck.length >= s5Units.length,
      `all arrive or end blocked (arrived ${arrived}, blocked ${run.stuck.length})`,
      c,
    );
    check(arrived === s5Units.length, 'all arrive via the other opening', c);
    check(lat !== undefined && lat <= 10, `re-path latency ${lat ?? 'n/a'} ticks <= 10`, c);
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S6
let s6Move: UnitEntity[] = [];
let s6Idle: UnitEntity[] = [];
const S6: Scenario = {
  id: 'S6',
  title: 'moving group passes through an idle group',
  maxSeconds: 60,
  window: WIN,
  criteria: 'idle units pushed aside, none pushed into a wall, none end overlapping',
  setup(ctx) {
    arena(ctx);
    ctx.setBlocked(196, ARENA.z0, 228, 174, true);
    ctx.setBlocked(196, 184, 228, ARENA.z1, true);
    s6Idle = ctx.spawn(24, 208, 175, { cols: 8, spacing: 1.15 });
    s6Move = ctx.spawn(16, 226, 176, { cols: 2, spacing: 1.2 });
    ctx.move(s6Move, 198, 179);
  },
  done: () => allIdle(s6Move),
  evaluate(ctx, run) {
    const c: string[] = [];
    const arrived = s6Move.filter((u) => dist(u, 198, 179) < 6).length;
    const o = restOverlap([...s6Move, ...s6Idle]);
    ctx.metrics['arrived'] = arrived;
    ctx.metrics['rest overlap'] = o;
    check(arrived === s6Move.length, `moving group arrived (${arrived}/${s6Move.length})`, c);
    check(o <= 0.2, `no overlap at rest (${(o * 100).toFixed(0)} % <= 20 %)`, c);
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S10
let s10Units: UnitEntity[] = [];
const S10: Scenario = {
  id: 'S10',
  title: 'determinism: 100 units, 2000 ticks, rerun and replay',
  maxSeconds: 2000 * TICK_DT,
  window: WIN,
  criteria: 'two runs and a replay end with the same state hash',
  setup(ctx) {
    arena(ctx);
    ctx.setBlocked(205, 160, 207, 185, true);
    ctx.setBlocked(205, 190, 207, 205, true);
    s10Units = ctx.spawn(100, 232, 156, { cols: 10, spacing: 1.2 });
    ctx.move(s10Units.slice(0, 50), 185, 175);
    ctx.move(s10Units.slice(50), 185, 200);
  },
  onTick(ctx, t) {
    if (t === 300) ctx.move(s10Units.slice(20, 80), 240, 160);
    if (t === 700)
      ctx.move(
        s10Units.filter((_, i) => i % 3 === 0),
        190,
        165,
      );
  },
  evaluate(ctx, run) {
    const c: string[] = [];
    const seed = ctx.seed;
    const again = runScenario(S10, { seed, invariants: false, verdict: false });
    const replayed = runScenario(S10, { seed, replay: ctx.log, invariants: false, verdict: false });
    ctx.metrics['hash run 1'] = run.hash.toString(16);
    ctx.metrics['hash run 2'] = again.run.hash.toString(16);
    ctx.metrics['hash replay'] = replayed.run.hash.toString(16);
    check(run.hash === again.run.hash, 'rerun gives the same hash', c);
    check(run.hash === replayed.run.hash, 'replay of the command log gives the same hash', c);
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S14 (movement part)
let s14Units: UnitEntity[] = [];
const S14: Scenario = {
  id: 'S14',
  title: '200 units ordered across the map (perf, movement part)',
  maxSeconds: 40,
  window: WIN,
  criteria: 'sim step p95 <= 4 ms, p99 <= 8 ms; no unit waits for a path > 1 s',
  setup(ctx) {
    arena(ctx);
    ctx.setBlocked(205, 150, 207, 175, true);
    ctx.setBlocked(205, 185, 207, 210, true);
    s14Units = ctx.spawn(200, 226, 152, { cols: 20, spacing: 1.2 });
    ctx.move(s14Units, 180, 190);
  },
  done: () => allIdle(s14Units),
  evaluate(ctx, run) {
    const c: string[] = [];
    const ms = [...run.stepMs].sort((a, b) => a - b);
    const q = (p: number): number => ms[Math.min(ms.length - 1, Math.floor(ms.length * p))] ?? 0;
    ctx.metrics['p50 ms'] = q(0.5);
    ctx.metrics['p95 ms'] = q(0.95);
    ctx.metrics['p99 ms'] = q(0.99);
    ctx.metrics['max wait for path s'] = (ctx.world.moveStats?.maxPathWaitTicks ?? 0) * TICK_DT;
    check(q(0.95) <= 4, `p95 ${q(0.95).toFixed(2)} ms <= 4 ms`, c);
    check(q(0.99) <= 8, `p99 ${q(0.99).toFixed(2)} ms <= 8 ms`, c);
    check((ctx.world.moveStats?.maxPathWaitTicks ?? 0) * TICK_DT <= 1, 'path wait <= 1 s', c);
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S7
let s7Att: UnitEntity[] = [];
let s7Foe: UnitEntity[] = [];
const S7: Scenario = {
  id: 'S7',
  title: 'Fight to a point, 5 enemies near the route',
  maxSeconds: 60,
  window: WIN,
  criteria: 'enemies killed; the group then continues and arrives; no unit idle on the route',
  setup(ctx) {
    arena(ctx);
    s7Att = ctx.spawn(10, 240, 178, { cols: 5, spacing: 1.2 });
    s7Foe = ctx.spawn(5, 212, 176, { cols: 5, spacing: 1.2, side: 'DEF' });
    ctx.order(s7Att, { kind: 'fight', x: 186, z: 180 });
  },
  done: (): boolean => s7Foe.every((u) => !u.alive) && allIdle(s7Att),
  evaluate(ctx, run) {
    const c: string[] = [];
    const alive = s7Att.filter((u) => u.alive);
    ctx.metrics['attackers alive'] = alive.length;
    check(
      s7Foe.every((u) => !u.alive),
      'all 5 enemies killed',
      c,
    );
    check(alive.length >= 5, `${alive.length}/10 attackers survive`, c);
    check(
      alive.every((u) => dist(u, 186, 180) < 6),
      'every survivor arrived within 6 m of the target',
      c,
    );
    check(
      alive.every((u) => !(u.move.mode === 'idle' && dist(u, 186, 180) >= 6)),
      'no unit idle on the route',
      c,
    );
    const done = run.results.filter((r) => r.kind === 'fight' && r.result === 'done');
    check(done.length >= alive.length, `Fight orders ended done (${done.length})`, c);
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S9
const S9_LINE = { p0: { x: 215, z: 160 }, p1: { x: 235, z: 160 } };
let s9Melee: UnitEntity[] = [];
let s9Ranged: UnitEntity[] = [];
let s9Siege: UnitEntity[] = [];
/** Position along the dragged line (left-right) of a unit. */
const s9Lat = (x: number, _z: number): number => x - S9_LINE.p0.x;
/** Distance in front of the line (the front is north, -z, for a west→east drag). */
const s9Front = (z: number): number => S9_LINE.p0.z - z;
const S9: Scenario = {
  id: 'S9',
  title: 'Line drag, 20 mixed units, 20 m line',
  maxSeconds: 60,
  window: WIN,
  criteria:
    'every unit ≤ 1 m from its slot; melee in the front rank; > 90 % of unit pairs keep their left-right order',
  setup(ctx) {
    arena(ctx);
    s9Melee = ctx.spawn(10, 205, 184, { cols: 10, spacing: 1.4 });
    s9Ranged = ctx.spawn(6, 205, 188, { cols: 6, spacing: 1.4, type: 'archer' });
    s9Siege = ctx.spawn(4, 205, 193, { cols: 4, spacing: 2.4, type: 'catapult' });
    const all = [...s9Melee, ...s9Ranged, ...s9Siege];
    const lat: Record<number, number> = {};
    for (const u of all) lat[u.id] = s9Lat(u.pos.x, u.pos.z);
    ctx.data['lat0'] = lat;
    ctx.order(all, { kind: 'move', x: 225, z: 160, formation: S9_LINE });
  },
  onTick(ctx, t) {
    if (t !== 2) return;
    const slots: Record<number, [number, number]> = {};
    for (const u of [...s9Melee, ...s9Ranged, ...s9Siege]) {
      const g = u.move.goal;
      if (g) slots[u.id] = [g.sx, g.sz];
    }
    ctx.data['slots'] = slots;
  },
  done: (ctx): boolean => ctx.tick > 40 && allIdle([...s9Melee, ...s9Ranged, ...s9Siege]),
  evaluate(ctx, run) {
    const c: string[] = [];
    const all = [...s9Melee, ...s9Ranged, ...s9Siege];
    const slots = ctx.data['slots'] as Record<number, [number, number]>;
    check(Object.keys(slots ?? {}).length === all.length, 'every unit got its own slot', c);
    let worst = 0;
    for (const u of all) {
      const sl = slots?.[u.id];
      if (sl) worst = Math.max(worst, dist(u, sl[0], sl[1]));
    }
    ctx.metrics['worst slot error m'] = worst.toFixed(2);
    check(worst <= 1, `every unit within 1 m of its slot (worst ${worst.toFixed(2)} m)`, c);
    const meanFront = (us: UnitEntity[]): number =>
      us.reduce((a, u) => a + s9Front(u.pos.z), 0) / Math.max(1, us.length);
    const [fm, fr, fs] = [meanFront(s9Melee), meanFront(s9Ranged), meanFront(s9Siege)];
    ctx.metrics['mean front m (melee/ranged/siege)'] =
      `${fm.toFixed(1)}/${fr.toFixed(1)}/${fs.toFixed(1)}`;
    check(fm > fr && fr > fs - 1e-6, 'melee in front of ranged in front of siege', c);
    // Left-right order is kept inside a role.
    const lat0 = ctx.data['lat0'] as Record<number, number>;
    let pairs = 0;
    let kept = 0;
    for (const grp of [s9Melee, s9Ranged, s9Siege]) {
      for (let i = 0; i < grp.length; i++)
        for (let j = i + 1; j < grp.length; j++) {
          const a = grp[i]!;
          const b = grp[j]!;
          const d0 = lat0[a.id]! - lat0[b.id]!;
          const d1 = s9Lat(a.pos.x, a.pos.z) - s9Lat(b.pos.x, b.pos.z);
          if (Math.abs(d0) < 0.05 || Math.abs(d1) < 0.05) continue;
          pairs++;
          if (d0 * d1 > 0) kept++;
        }
    }
    ctx.metrics['order kept'] = `${kept}/${pairs}`;
    check(
      pairs === 0 || kept / pairs > 0.9,
      `${kept}/${pairs} pairs keep their left-right order`,
      c,
    );
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S9b
let s9bAtt: UnitEntity[] = [];
let s9bFoe: UnitEntity[] = [];
const S9B: Scenario = {
  id: 'S9b',
  title: 'Fight to a line with 4 enemies on the way (F6)',
  maxSeconds: 80,
  window: WIN,
  criteria: 'enemies die; every survivor walks to its slot afterwards, none idles at the fight',
  setup(ctx) {
    arena(ctx);
    s9bAtt = ctx.spawn(12, 220, 196, { cols: 6, spacing: 1.3 });
    s9bFoe = ctx.spawn(4, 224, 176, { cols: 4, spacing: 1.2, side: 'DEF' });
    ctx.order(s9bAtt, {
      kind: 'fight',
      x: 225,
      z: 160,
      formation: { p0: { x: 217, z: 160 }, p1: { x: 233, z: 160 } },
    });
  },
  onTick(ctx, t) {
    if (t !== 2) return;
    const slots: Record<number, [number, number]> = {};
    for (const u of s9bAtt) {
      const g = u.move.goal;
      if (g) slots[u.id] = [g.sx, g.sz];
    }
    ctx.data['slots'] = slots;
  },
  done: (ctx): boolean => ctx.tick > 40 && s9bFoe.every((u) => !u.alive) && allIdle(s9bAtt),
  evaluate(ctx, run) {
    const c: string[] = [];
    const alive = s9bAtt.filter((u) => u.alive);
    const slots = ctx.data['slots'] as Record<number, [number, number]>;
    check(
      s9bFoe.every((u) => !u.alive),
      'all enemies killed',
      c,
    );
    let worst = 0;
    for (const u of alive) {
      const sl = slots?.[u.id];
      if (sl) worst = Math.max(worst, dist(u, sl[0], sl[1]));
    }
    ctx.metrics['worst slot error m'] = worst.toFixed(2);
    check(alive.length >= 6, `${alive.length}/12 attackers survive`, c);
    check(worst <= 2.5, `every survivor reached its slot (worst ${worst.toFixed(2)} m)`, c);
    check(
      alive.every((u) => u.pos.z < 168),
      'nobody stays idle at the fight location',
      c,
    );
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S11
let s11A: UnitEntity[] = [];
let s11B: UnitEntity[] = [];
const S11: Scenario = {
  id: 'S11',
  title: 'Order queue: Move A, Fight B, Move C (Shift); replacing clears the queue',
  maxSeconds: 60,
  window: WIN,
  criteria: 'executed in order, done events in order; a plain order without queue cancels the rest',
  setup(ctx) {
    arena(ctx);
    s11A = ctx.spawn(6, 244, 160, { cols: 3, spacing: 1.2 });
    s11B = ctx.spawn(4, 244, 196, { cols: 2, spacing: 1.2 });
    ctx.order(s11A, { kind: 'move', x: 224, z: 160 });
    ctx.order(s11A, { kind: 'fight', x: 224, z: 175, queue: true });
    ctx.order(s11A, { kind: 'move', x: 200, z: 175, queue: true });
    ctx.order(s11B, { kind: 'move', x: 200, z: 196 });
    ctx.order(s11B, { kind: 'fight', x: 200, z: 206, queue: true });
  },
  onTick(ctx, t) {
    if (t === 20) {
      ctx.data['lenBefore'] = s11B.map((u) => u.orders.length);
      ctx.order(s11B, { kind: 'move', x: 235, z: 196 });
      ctx.data['lenAfter'] = s11B.map((u) => u.orders.length);
    }
  },
  done: () => allIdle(s11A) && allIdle(s11B),
  evaluate(ctx, run) {
    const c: string[] = [];
    let ordered = true;
    for (const u of s11A) {
      const rs = run.results.filter((r) => r.id === u.id && r.result === 'done');
      const kinds = rs.map((r) => r.kind).join(',');
      const ids = rs.map((r) => r.orderId);
      if (kinds !== 'move,fight,move' || !(ids[0]! < ids[1]! && ids[1]! < ids[2]!)) ordered = false;
      if (!(rs.length === 3 && rs[0]!.tick < rs[1]!.tick && rs[1]!.tick < rs[2]!.tick))
        ordered = false;
    }
    check(ordered, 'queue: done events move, fight, move in order for every unit', c);
    check(
      s11A.every((u) => dist(u, 200, 175) < 6),
      'queue: every unit ends near C',
      c,
    );
    check(
      (ctx.data['lenBefore'] as number[]).every((n) => n === 2) &&
        (ctx.data['lenAfter'] as number[]).every((n) => n === 1),
      'replace: queue of 2 became 1',
      c,
    );
    const cancelled = run.results.filter(
      (r) => r.result === 'cancelled' && s11B.some((u) => u.id === r.id),
    );
    check(cancelled.length === 2 * s11B.length, `replace: ${cancelled.length} cancelled events`, c);
    check(
      s11B.every((u) => dist(u, 235, 196) < 6),
      'replace: units went to the new point only',
      c,
    );
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S12
let s12Leader: UnitEntity[] = [];
let s12Guards: UnitEntity[] = [];
let s12Foe: UnitEntity[] = [];
let s12Patrol: UnitEntity[] = [];
let s12Hold: UnitEntity[] = [];
let s12Movers: UnitEntity[] = [];
let s12Stop: UnitEntity[] = [];
const S12: Scenario = {
  id: 'S12',
  title: 'Guard / Patrol / Hold / Stop',
  maxSeconds: 75,
  window: WIN,
  criteria:
    'Guard follows within 4 m and defends; Patrol loops >= 3 times; Hold never moves and is never pushed; Stop clears the queue within 1 tick',
  setup(ctx) {
    arena(ctx);
    // Guard
    s12Leader = ctx.spawn(1, 246, 160, { type: 'shieldbearer' });
    s12Guards = ctx.spawn(3, 247, 162, { cols: 3, spacing: 1.2 });
    s12Foe = ctx.spawn(1, 214, 163, { side: 'DEF' });
    ctx.order(s12Guards, { kind: 'guard', targetId: s12Leader[0]!.id });
    ctx.move(s12Leader, 190, 160);
    // Patrol (30 m)
    s12Patrol = ctx.spawn(3, 196, 205, { cols: 3, spacing: 1.2 });
    ctx.order(s12Patrol, { kind: 'patrol', x: 226, z: 205 });
    // Hold: three units hold in the path of a moving group
    s12Hold = ctx.spawn(3, 214, 186, { cols: 3, spacing: 1.2 });
    ctx.hold(s12Hold);
    s12Movers = ctx.spawn(6, 245, 186, { cols: 3, spacing: 1.2 });
    ctx.move(s12Movers, 186, 187);
    // Stop
    s12Stop = ctx.spawn(2, 245, 170, { cols: 2, spacing: 1.2 });
    ctx.order(s12Stop, { kind: 'move', x: 190, z: 170 });
    ctx.order(s12Stop, { kind: 'move', x: 190, z: 175, queue: true });
    ctx.data['holdStart'] = s12Hold.map((u) => ({ x: u.pos.x, z: u.pos.z }));
  },
  onTick(ctx, t) {
    const o = s12Patrol[0]!.orders[0];
    if (o && o.kind === 'patrol') {
      const legs =
        ((ctx.data['legs'] as number | undefined) ?? 0) +
        (o.pointIdx !== ctx.data['lastIdx'] ? 1 : 0);
      ctx.data['legs'] = legs;
      ctx.data['lastIdx'] = o.pointIdx;
    }
    if (t === 30) {
      ctx.stop(s12Stop);
      ctx.data['stopAtOnce'] = s12Stop.every(
        (u) => u.orders.length === 0 && u.move.mode === 'idle',
      );
      ctx.data['stopPos'] = s12Stop.map((u) => ({ x: u.pos.x, z: u.pos.z }));
    }
  },
  evaluate(ctx, run) {
    const c: string[] = [];
    const lead = s12Leader[0]!;
    const far = Math.max(...s12Guards.map((u) => dist(u, lead.pos.x, lead.pos.z)));
    ctx.metrics['guard max distance'] = far;
    ctx.metrics['leader pos'] =
      `${lead.pos.x.toFixed(1)},${lead.pos.z.toFixed(1)} alive=${lead.alive} mode=${lead.move.mode} hp=${lead.hp}`;
    check(lead.alive && dist(lead, 190, 160) < 6, 'leader arrived', c);
    check(far <= 4, `guards within 4 m of the guarded unit (max ${far.toFixed(1)} m)`, c);
    check(!s12Foe[0]!.alive, 'guards and leader killed the attacker', c);
    check(
      s12Guards.some((u) => u.combat.lastAttackTick > -1e8),
      'a guard took part in the fight',
      c,
    );
    const legs = Math.max(0, ((ctx.data['legs'] as number) ?? 0) - 1);
    ctx.metrics['patrol legs'] = legs;
    check(legs >= 6, `patrol completed ${(legs / 2).toFixed(1)} loops (>= 3)`, c);
    const start = ctx.data['holdStart'] as { x: number; z: number }[];
    const moved = Math.max(
      ...s12Hold.map((u, i) => Math.hypot(u.pos.x - start[i]!.x, u.pos.z - start[i]!.z)),
    );
    ctx.metrics['hold drift'] = moved;
    check(
      moved < 0.05 && s12Hold.every((u) => u.move.mode === 'hold'),
      `held units never moved (${moved.toFixed(3)} m)`,
      c,
    );
    check(
      s12Movers.every((u) => dist(u, 186, 187) < 8),
      'the moving group got past the holders',
      c,
    );
    check(ctx.data['stopAtOnce'] === true, 'Stop clears the queue at once', c);
    const sp = ctx.data['stopPos'] as { x: number; z: number }[];
    check(
      s12Stop.every((u, i) => Math.hypot(u.pos.x - sp[i]!.x, u.pos.z - sp[i]!.z) < 0.5),
      'stopped units stay where they stopped',
      c,
    );
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S2b (U4 extra 2)
let s2bUnits: UnitEntity[] = [];
const S2B: Scenario = {
  id: 'S2b',
  title: '60 units through one 3 m gate (queue is not blocked)',
  maxSeconds: 120,
  window: WIN,
  criteria: 'all pass; no blocked events; no invariant violations',
  setup(ctx) {
    arena(ctx);
    ctx.setBlocked(S2_WALL.x0, ARENA.z0, S2_WALL.x1, S2_WALL.gz0, true);
    ctx.setBlocked(S2_WALL.x0, S2_WALL.gz1, S2_WALL.x1, ARENA.z1, true);
    s2bUnits = ctx.spawn(60, 222, 168, { cols: 8, spacing: 1.2 });
    ctx.move(s2bUnits, 190, 180);
  },
  onTick(ctx, t) {
    const seen = (ctx.data['pass'] ??= new Map<number, number>()) as Map<number, number>;
    for (const u of s2bUnits) if (!seen.has(u.id) && u.pos.x < S2_WALL.x0) seen.set(u.id, t);
  },
  done: () => allIdle(s2bUnits),
  evaluate(ctx, run) {
    const c: string[] = [];
    const seen = (ctx.data['pass'] ?? new Map<number, number>()) as Map<number, number>;
    ctx.metrics['passed'] = seen.size;
    ctx.metrics['last pass s'] = Math.max(0, ...seen.values()) * TICK_DT;
    check(seen.size === s2bUnits.length, `all passed (${seen.size}/${s2bUnits.length})`, c);
    check(run.stuck.length === 0, `no blocked events (${run.stuck.length})`, c);
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S7b / S7c (U4 extra 1)
const S7B_WALL = { x0: 210, x1: 212, gz0: 178, gz1: 182 };
let s7bAtt: UnitEntity[] = [];
let s7bRam: UnitEntity[] = [];
let s7bGate: StructureEntity | null = null;
const S7B: Scenario = {
  id: 'S7b',
  title: 'Fight to a point behind a closed enemy wall with a gate',
  maxSeconds: 90,
  window: WIN,
  criteria: 'no blocked order; the gate is broken; every survivor arrives within 6 m',
  setup(ctx) {
    arena(ctx);
    ctx.structure('woodWall', 'DEF', S7B_WALL.x0, ARENA.z0, S7B_WALL.x1, S7B_WALL.gz0);
    ctx.structure('woodWall', 'DEF', S7B_WALL.x0, S7B_WALL.gz1, S7B_WALL.x1, ARENA.z1);
    s7bGate = ctx.structure(
      'gate',
      'DEF',
      S7B_WALL.x0,
      S7B_WALL.gz0,
      S7B_WALL.x1,
      S7B_WALL.gz1,
      800,
    );
    s7bAtt = ctx.spawn(6, 232, 178, { cols: 3, spacing: 1.2 });
    s7bRam = ctx.spawn(1, 238, 180, { type: 'ram' });
    ctx.order([...s7bAtt, ...s7bRam], { kind: 'fight', x: 190, z: 180 });
  },
  done: () => !s7bGate!.alive && allIdle([...s7bAtt, ...s7bRam]),
  evaluate(ctx, run) {
    const c: string[] = [];
    const all = [...s7bAtt, ...s7bRam];
    const blocked = run.results.filter((r) => r.result === 'blocked');
    ctx.metrics['blocked'] = blocked.length;
    check(blocked.length === 0, `no blocked orders (${blocked.length})`, c);
    check(!s7bGate!.alive, 'the gate was broken', c);
    check(
      all.every((u) => !u.alive || dist(u, 190, 180) < 6),
      'every survivor arrived within 6 m of the target',
      c,
    );
    noViolations(run, c);
    return finish(c);
  },
};

let s7cAtt: UnitEntity[] = [];
let s7cRam: UnitEntity[] = [];
let s7cGate: StructureEntity | null = null;
const S7C: Scenario = {
  id: 'S7c',
  title: 'Fight past an enemy wall with a long way around: only the ram breaches',
  maxSeconds: 90,
  window: WIN,
  criteria:
    'the ram breaks the gate; the infantry walks around and never hits the gate; nobody blocked',
  setup(ctx) {
    arena(ctx);
    // Wall from the south edge to z 202 with a gate; the way around is through z 202..210.
    ctx.structure('woodWall', 'DEF', S7B_WALL.x0, ARENA.z0, S7B_WALL.x1, S7B_WALL.gz0);
    ctx.structure('woodWall', 'DEF', S7B_WALL.x0, S7B_WALL.gz1, S7B_WALL.x1, 202);
    s7cGate = ctx.structure(
      'gate',
      'DEF',
      S7B_WALL.x0,
      S7B_WALL.gz0,
      S7B_WALL.x1,
      S7B_WALL.gz1,
      600,
    );
    s7cAtt = ctx.spawn(6, 220, 176, { cols: 3, spacing: 1.2 });
    s7cRam = ctx.spawn(1, 224, 180, { type: 'ram' });
    ctx.order([...s7cAtt, ...s7cRam], { kind: 'fight', x: 200, z: 180 });
  },
  onTick(ctx) {
    if (s7cAtt.some((u) => u.combat.targetId === s7cGate!.id)) ctx.data['infantryHitGate'] = true;
  },
  done: () => !s7cGate!.alive && allIdle([...s7cAtt, ...s7cRam]),
  evaluate(ctx, run) {
    const c: string[] = [];
    const blocked = run.results.filter((r) => r.result === 'blocked');
    check(blocked.length === 0, `no blocked orders (${blocked.length})`, c);
    check(!s7cGate!.alive, 'the ram broke the gate', c);
    check(ctx.data['infantryHitGate'] !== true, 'the infantry never targeted the gate', c);
    check(
      [...s7cAtt, ...s7cRam].every((u) => !u.alive || dist(u, 200, 180) < 6),
      'everyone arrived within 6 m of the target',
      c,
    );
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S8
let s8Att: UnitEntity[] = [];
let s8Foe: UnitEntity | null = null;
const S8: Scenario = {
  id: 'S8',
  title: '12 melee vs 1 target, open ground',
  maxSeconds: 8,
  window: WIN,
  criteria:
    'all assigned a slot or retargeted within 2 s; >= 90 % attacked within 4 s; no pile-up > 2 m from the target',
  setup(ctx) {
    arena(ctx);
    s8Foe = ctx.spawn(1, 214, 180, { side: 'DEF', type: 'shieldbearer' })[0]!;
    s8Foe.hp = s8Foe.maxHp = 1e6;
    s8Foe.stance.fire = 'holdFire';
    ctx.hold([s8Foe]);
    s8Att = ctx.spawn(12, 219, 178, { cols: 4, spacing: 1.2 });
    ctx.order(s8Att, { kind: 'attack', targetId: s8Foe.id });
  },
  onTick(ctx, t) {
    if (t === 40) {
      ctx.data['slotted'] = s8Att.filter(
        (u) =>
          (u.combat.slotTargetId === s8Foe!.id && u.combat.slotRing >= 0) ||
          u.combat.targetId !== s8Foe!.id,
      ).length;
    }
    if (t === 80) {
      ctx.data['attacked'] = s8Att.filter((u) => u.combat.lastAttackTick >= 0).length;
      const f = s8Foe!;
      ctx.data['pile'] = Math.max(
        ...s8Att.map((u) => dist(u, f.pos.x, f.pos.z) - u.radius - f.radius),
      );
    }
  },
  evaluate(ctx, run) {
    const c: string[] = [];
    const slotted = (ctx.data['slotted'] as number) ?? 0;
    const attacked = (ctx.data['attacked'] as number) ?? 0;
    const pile = (ctx.data['pile'] as number) ?? Infinity;
    ctx.metrics['slotted at 2 s'] = slotted;
    ctx.metrics['attacked by 4 s'] = attacked;
    ctx.metrics['farthest attacker m'] = pile;
    check(slotted === 12, `slot or retarget within 2 s (${slotted}/12)`, c);
    check(attacked >= 11, `attacked within 4 s (${attacked}/12, >= 90 %)`, c);
    check(
      pile <= 2,
      `no pile-up: farthest attacker ${pile.toFixed(2)} m <= 2 m from the target`,
      c,
    );
    noViolations(run, c);
    return finish(c);
  },
};

// ---------------------------------------------------------------- S13
let s13Att: UnitEntity[] = [];
let s13Wall: UnitEntity[] = [];
let s13Target: UnitEntity | null = null;
const S13: Scenario = {
  id: 'S13',
  title: 'explicit Attack on a target behind others',
  maxSeconds: 60,
  window: WIN,
  criteria:
    'units reach and focus the target, ignore the others until it dies, then resume the queue',
  setup(ctx) {
    arena(ctx);
    s13Wall = ctx.spawn(4, 218, 176, { side: 'DEF', cols: 1, spacing: 2.4 });
    for (const u of s13Wall) u.stance.fire = 'holdFire';
    ctx.hold(s13Wall);
    s13Target = ctx.spawn(1, 212, 179.5, { side: 'DEF', type: 'archer' })[0]!;
    s13Target.stance.fire = 'holdFire';
    ctx.hold([s13Target]);
    s13Att = ctx.spawn(8, 232, 177, { cols: 4, spacing: 1.2 });
    ctx.order(s13Att, { kind: 'attack', targetId: s13Target.id });
    ctx.order(s13Att, { kind: 'move', x: 196, z: 180, queue: true });
  },
  onTick(ctx) {
    if (!s13Target!.alive) {
      ctx.data['deadAt'] ??= ctx.tick;
      return;
    }
    for (const u of s13Att) {
      if (u.combat.targetId !== 0 && u.combat.targetId !== s13Target!.id)
        ctx.data['strayed'] = true;
    }
  },
  done: () => !s13Target!.alive && allIdle(s13Att),
  evaluate(ctx, run) {
    const c: string[] = [];
    const deadAt = ctx.data['deadAt'] as number | undefined;
    ctx.metrics['target dead s'] = deadAt !== undefined ? deadAt * TICK_DT : -1;
    check(deadAt !== undefined, 'the target was killed', c);
    check(ctx.data['strayed'] !== true, 'nobody switched to another target before it died', c);
    check(
      s13Att.every((u) => dist(u, 196, 180) < 6),
      'the queued Move ran afterwards (all within 6 m of its point)',
      c,
    );
    const done = run.results.filter((r) => r.kind === 'attack' && r.result === 'targetDead');
    check(done.length === s13Att.length, `Attack ended targetDead for all (${done.length})`, c);
    noViolations(run, c);
    return finish(c);
  },
};

export const SCENARIOS: Scenario[] = [
  S1,
  S2,
  S2B,
  S3,
  S4,
  S5,
  S6,
  S7,
  S7B,
  S7C,
  S8,
  S9,
  S9B,
  S10,
  S11,
  S12,
  S13,
  S14,
];

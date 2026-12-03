import { TICK_DT } from '../time';
import type { UnitEntity } from '../world/entities';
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
  units.every((u) => !u.alive || u.move.mode === 'idle');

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

export const SCENARIOS: Scenario[] = [S1, S2, S3, S4, S5, S6, S10, S14];

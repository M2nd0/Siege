import type { Side, StructureType, UnitType } from '@siege/shared';
import type { StructureEntity, UnitEntity } from '../world/entities';
import { createStructure } from '../structures/structures';
import { createWorld, drainEvents, type World } from '../world/world';
import { stepWorld } from '../world/step';
import { stateHash } from '../world/hash';
import { spawnUnit } from '../units/spawn';
import { TICK_DT } from '../time';
import { InvariantMonitor, type Violation } from './invariants';
import { asciiMap, type AsciiWindow } from './ascii';
import { moveGroup, type GroupMoveOpts } from './commands';
import { issueOrder, stopOrders, toggleHold, type IssueSpec } from '../units/orderQueue';

/** One logged command: enough to re-run a scenario exactly (UNIT_CONTROL v1.2 D3). */
export type LoggedCommand =
  | {
      tick: number;
      kind: 'move';
      ids: number[];
      x: number;
      z: number;
      opts: GroupMoveOpts;
    }
  | { tick: number; kind: 'order'; ids: number[]; spec: IssueSpec }
  | { tick: number; kind: 'hold' | 'stop'; ids: number[] };

export interface ReplayLog {
  scenario: string;
  seed: number;
  commands: LoggedCommand[];
}

export interface StuckEvent {
  tick: number;
  id: number;
  x: number;
  z: number;
  result: string;
}

export interface ScenarioCtx {
  world: World;
  seed: number;
  /** Spawns `n` units on a grid with the first at (x0, z0), `cols` per row. */
  spawn(
    n: number,
    x0: number,
    z0: number,
    opts?: { cols?: number; spacing?: number; type?: UnitType; side?: 'ATT' | 'DEF' },
  ): UnitEntity[];
  /** Group move order (logged, replayable). */
  move(units: UnitEntity[], x: number, z: number, opts?: GroupMoveOpts): void;
  /** Order through the queue (UNIT_CONTROL §3): Move, Fight, Attack, Patrol, Guard (logged). */
  order(units: UnitEntity[], spec: IssueSpec): void;
  /** Hold toggle / Stop (logged). */
  hold(units: UnitEntity[]): void;
  stop(units: UnitEntity[]): void;
  /** Marks/clears a rectangle of cells as unwalkable (walls, gates). */
  setBlocked(x0: number, z0: number, x1: number, z1: number, blocked: boolean): void;
  /** Places a structure on the cells x0..x1-1, z0..z1-1 (optional HP override). */
  structure(
    type: StructureType,
    side: Side,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    hp?: number,
  ): StructureEntity;
  /** Clears terrain and walls in a rectangle (flat test arena). */
  flatten(x0: number, z0: number, x1: number, z1: number): void;
  /** Command log of this run (D3). */
  log: ReplayLog;
  /** Per-run scratch state for scenario callbacks. */
  data: Record<string, unknown>;
  /** Free-form notes shown in the report. */
  note(msg: string): void;
  /** Extra numbers a scenario wants in the report. */
  metrics: Record<string, number | string>;
  tick: number;
}

export interface Verdict {
  pass: boolean;
  /** Criteria lines `[ok] …` / `[FAIL] …`. */
  checks: string[];
}

export interface Scenario {
  id: string;
  title: string;
  maxSeconds: number;
  /** Footprint for the ASCII report. */
  window: AsciiWindow;
  /** Free-form pass criteria text for the report. */
  criteria: string;
  setup(ctx: ScenarioCtx): void;
  onTick?(ctx: ScenarioCtx, tick: number): void;
  /** Stop early when true (checked every tick after `minTicks`). */
  done?(ctx: ScenarioCtx): boolean;
  evaluate(ctx: ScenarioCtx, run: RunData): Verdict;
}

export interface RunData {
  ticks: number;
  seconds: number;
  /** Tick each tracked unit first reported an idle (finished) state, -1 = never. */
  idleTick: Map<number, number>;
  stuck: StuckEvent[];
  /** Every `order_result` of the run, in order (O4). */
  results: { tick: number; id: number; orderId: number; kind: string; result: string }[];
  violations: Violation[];
  hash: number;
  /** Wall-clock ms of every `stepWorld` (perf scenarios). */
  stepMs: number[];
  ascii: { label: string; text: string }[];
}

export interface ScenarioResult {
  id: string;
  title: string;
  seed: number;
  pass: boolean;
  checks: string[];
  metrics: Record<string, number | string>;
  notes: string[];
  run: RunData;
  log: ReplayLog;
  units: UnitEntity[];
}

export function runScenario(
  sc: Scenario,
  opts: {
    seed?: number;
    ascii?: boolean;
    replay?: ReplayLog;
    invariants?: boolean;
    /** Skip the verdict (nested determinism re-runs only need the hash). */
    verdict?: boolean;
    /** Monotonic clock in ms for step timings (performance.now); default: none. */
    clock?: () => number;
  } = {},
): ScenarioResult {
  const seed = opts.seed ?? 1;
  const clock = opts.clock ?? (() => 0);
  const world = createWorld({ seed, techLocks: false, clock });
  const log: ReplayLog = { scenario: sc.id, seed, commands: [] };
  const notes: string[] = [];
  const metrics: Record<string, number | string> = {};
  const all: UnitEntity[] = [];
  const replay = opts.replay;
  const ctx: ScenarioCtx = {
    world,
    seed,
    metrics,
    data: {},
    log,
    tick: 0,
    note: (m) => notes.push(m),
    spawn(n, x0, z0, o = {}) {
      const cols = o.cols ?? Math.ceil(Math.sqrt(n));
      const sp = o.spacing ?? 1.2;
      const out: UnitEntity[] = [];
      for (let i = 0; i < n; i++) {
        const u = spawnUnit(
          world,
          o.type ?? 'swordsman',
          o.side ?? 'ATT',
          x0 + (i % cols) * sp,
          z0 + Math.floor(i / cols) * sp,
        );
        out.push(u);
        all.push(u);
      }
      return out;
    },
    move(units, x, z, o = {}) {
      if (replay) return;
      log.commands.push({
        tick: world.tick,
        kind: 'move',
        ids: units.map((u) => u.id),
        x,
        z,
        opts: o,
      });
      moveGroup(world, units, x, z, o);
    },
    order(units, spec) {
      if (replay) return;
      log.commands.push({ tick: world.tick, kind: 'order', ids: units.map((u) => u.id), spec });
      issueOrder(world, units, spec);
    },
    hold(units) {
      if (replay) return;
      log.commands.push({ tick: world.tick, kind: 'hold', ids: units.map((u) => u.id) });
      toggleHold(world, units);
    },
    stop(units) {
      if (replay) return;
      log.commands.push({ tick: world.tick, kind: 'stop', ids: units.map((u) => u.id) });
      stopOrders(world, units);
    },
    flatten(x0, z0, x1, z1) {
      const nav = world.nav;
      for (let z = z0; z < z1; z++) {
        for (let x = x0; x < x1; x++) {
          nav.walkable[z * nav.size + x] = 1;
          nav.terrain[z * nav.size + x] = 0;
        }
      }
      nav.terrainChanged();
    },
    structure(type, side, x0, z0, x1, z1, hp) {
      const N = world.nav.size;
      const cells: number[] = [];
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) cells.push(z * N + x);
      const st = createStructure(world, type, side, cells, { x0, z0, x1, z1 });
      if (hp !== undefined) st.hp = st.maxHp = hp;
      return st;
    },
    setBlocked(x0, z0, x1, z1, blocked) {
      const nav = world.nav;
      for (let z = z0; z < z1; z++)
        for (let x = x0; x < x1; x++) nav.walkable[z * nav.size + x] = blocked ? 0 : 1;
      nav.terrainChanged();
    },
  };
  sc.setup(ctx);
  const mon = new InvariantMonitor(world, all);
  const run: RunData = {
    ticks: 0,
    seconds: 0,
    idleTick: new Map(),
    stuck: [],
    results: [],
    violations: [],
    hash: 0,
    stepMs: [],
    ascii: [],
  };
  const maxTicks = Math.round(sc.maxSeconds / TICK_DT);
  const snapEvery = Math.round(5 / TICK_DT);
  if (opts.ascii) run.ascii.push({ label: 't=0.0s', text: asciiMap(world, all, sc.window) });
  const cmds = replay ? replay.commands : [];
  let ci = 0;
  for (let t = 0; t < maxTicks; t++) {
    ctx.tick = t;
    while (ci < cmds.length && cmds[ci]!.tick <= world.tick) {
      const c = cmds[ci++]!;
      const us = c.ids.map((id) => world.entities.get(id as never) as UnitEntity).filter(Boolean);
      if (c.kind === 'move') moveGroup(world, us, c.x, c.z, c.opts);
      else if (c.kind === 'order') issueOrder(world, us, c.spec);
      else if (c.kind === 'hold') toggleHold(world, us);
      else stopOrders(world, us);
    }
    if (!replay) sc.onTick?.(ctx, t);
    const t0 = clock();
    stepWorld(world);
    run.stepMs.push(clock() - t0);
    for (const ev of drainEvents(world)) {
      if (ev.t === 'order_result') {
        run.results.push({
          tick: world.tick,
          id: ev.id,
          orderId: ev.orderId,
          kind: ev.kind,
          result: ev.result,
        });
      }
      if (ev.t === 'order_result' && ev.result === 'blocked') {
        run.stuck.push({ tick: world.tick, id: ev.id, x: ev.x, z: ev.z, result: ev.result });
      }
    }
    for (const u of all) {
      if (u.alive && u.move.mode === 'idle' && !run.idleTick.has(u.id) && t > 0) {
        run.idleTick.set(u.id, world.tick);
      } else if (u.move.mode !== 'idle' && u.move.mode !== 'hold') run.idleTick.delete(u.id);
    }
    if (opts.invariants !== false) mon.step();
    if (opts.ascii && (t + 1) % snapEvery === 0) {
      run.ascii.push({
        label: `t=${((t + 1) * TICK_DT).toFixed(1)}s`,
        text: asciiMap(world, all, sc.window),
      });
    }
    run.ticks = t + 1;
    if (sc.done?.(ctx)) break;
  }
  run.seconds = run.ticks * TICK_DT;
  run.hash = stateHash(world);
  run.violations = mon.violations;
  if (opts.ascii)
    run.ascii.push({
      label: `end ${run.seconds.toFixed(1)}s`,
      text: asciiMap(world, all, sc.window),
    });
  const verdict: Verdict =
    opts.verdict === false ? { pass: true, checks: [] } : sc.evaluate(ctx, run);
  return {
    id: sc.id,
    title: sc.title,
    seed,
    pass: verdict.pass,
    checks: verdict.checks,
    metrics,
    notes,
    run,
    log,
    units: all,
  };
}

/** Text report for `pnpm sim:scenario` and the baseline table (D2). */
export function formatReport(r: ScenarioResult, sc: Scenario, withAscii: boolean): string {
  const L: string[] = [];
  L.push(
    `== ${r.id} ${r.title}  seed=${r.seed}  ${r.pass ? 'PASS' : 'FAIL'}  (${r.run.seconds.toFixed(1)} s sim)`,
  );
  L.push(`criteria: ${sc.criteria}`);
  for (const c of r.checks) L.push(`  ${c}`);
  for (const [k, v] of Object.entries(r.metrics))
    L.push(`  ${k} = ${typeof v === 'number' ? round(v) : v}`);
  const arr = r.units
    .map((u) => ({ id: u.id, t: r.run.idleTick.get(u.id) }))
    .filter((a) => a.t !== undefined)
    .map((a) => (a.t! * TICK_DT).toFixed(1));
  if (arr.length > 0) {
    L.push(
      `  idle/arrival times (s): ${arr.length}/${r.units.length} units: ${arr.slice(0, 60).join(' ')}${arr.length > 60 ? ' …' : ''}`,
    );
  } else L.push(`  idle/arrival times: none`);
  L.push(`  stuck events (blocked): ${r.run.stuck.length}`);
  for (const s of r.run.stuck.slice(0, 20)) {
    L.push(
      `    t=${(s.tick * TICK_DT).toFixed(1)}s unit ${s.id} at (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`,
    );
  }
  L.push(`  invariant violations: ${r.run.violations.length}`);
  for (const v of r.run.violations.slice(0, 10)) {
    L.push(`    t=${(v.tick * TICK_DT).toFixed(1)}s ${v.rule}: ${v.detail}`);
  }
  for (const n of r.notes) L.push(`  note: ${n}`);
  L.push(`  state hash: ${r.run.hash.toString(16)}`);
  if (withAscii) for (const a of r.run.ascii) L.push(`--- ${a.label}`, a.text);
  return L.join('\n');
}

const round = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(2));

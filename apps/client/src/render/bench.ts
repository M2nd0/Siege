/**
 * Benchmark scene `?bench=1[&gfx=low|medium|high][&secs=10]` (TECH_PLAN §11.3, P13-6): 150
 * units walking and dying (≈ 40 active ragdolls), 20 walls being damaged and collapsing, area
 * effects, projectiles and ability effects, rendered by the real `GameRenderer`. Frame times are
 * collected after a warm-up; the result is shown on screen and in `window.__bench`.
 */
import {
  UnitState,
  getBuiltMap,
  sampleHeight,
  toEntityId,
  type BuiltMap,
  type ViewEntity,
} from '@siege/shared';
import type { SimEvent } from '@siege/sim';
import { loadModels } from '../assets/models';
import { initPhysics } from '../fx/physics';
import { getGfxLevel } from '../fx/gfx';
import { MatchState } from '../game/MatchState';
import { GameRenderer } from './GameRenderer';
import { formatBenchLine, percentile } from './benchStats';
import { OrderTracker, buildOrderLines } from '../game/orderTracker';

export interface BenchResult {
  level: string;
  frames: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  ragdollsPeak: number;
  chunksPeak: number;
  particlesPeak: number;
  draws: number;
  triangles: number;
  /** K10: selection rings + order lines + formation ghost for 150 selected units, CPU ms per frame. */
  selectionAvgMs: number;
  selectionP95Ms: number;
  /** The copy-paste result line (`BENCH gfx=… p95=…`). */
  line: string;
}

declare global {
  interface Window {
    __bench?: BenchResult | { running: true };
  }
}

const UNITS = 150;
const WALLS = 20;
const TYPES = ['swordsman', 'shieldbearer', 'archer', 'footman', 'crossbowman'] as const;

export { percentile };

export async function startBench(
  host: HTMLElement,
  search: string,
  cancelled: () => boolean = () => false,
): Promise<{ dispose(): void } | null> {
  const q = new URLSearchParams(search);
  const secs = Math.max(2, Number(q.get('secs')) || 10);
  const warm = 2;
  window.__bench = { running: true };
  await loadModels();
  await initPhysics().catch(() => undefined);
  if (cancelled()) return null;
  const map: BuiltMap = getBuiltMap('blackforest');
  const r = new GameRenderer(host, map);
  const state = new MatchState(50);
  const cc = map.def.castleCenter;
  let rngS = 12345;
  const rnd = (): number => (rngS = (rngS * 1664525 + 1013904223) >>> 0) / 2 ** 32;

  let nextId = 1;
  const mkEnt = (
    p: Partial<ViewEntity> & Pick<ViewEntity, 'kind' | 'type' | 'x' | 'z'>,
  ): ViewEntity => ({
    id: toEntityId(nextId++),
    side: 'ATT',
    y: 0,
    yaw: 0,
    hp: 100,
    maxHp: 100,
    layer: 0,
    state: UnitState.MOVING,
    flags: 0,
    ...p,
  });
  const units: { e: ViewEntity; vx: number; vz: number }[] = [];
  const spawnUnit = (): void => {
    const a = rnd() * Math.PI * 2;
    const d = 8 + rnd() * 30;
    const x = cc.x + Math.cos(a) * d;
    const z = cc.z + Math.sin(a) * d;
    const type = TYPES[Math.floor(rnd() * TYPES.length)]!;
    const e = mkEnt({ kind: 'Unit', type, x, z, side: rnd() < 0.5 ? 'ATT' : 'DEF', y: 0 });
    units.push({ e, vx: (rnd() - 0.5) * 3, vz: (rnd() - 0.5) * 3 });
  };
  for (let i = 0; i < UNITS; i++) spawnUnit();
  const walls = map.structures
    .filter((s) => s.type.includes('wall'))
    .slice(0, WALLS)
    .map((s) =>
      mkEnt({
        kind: 'Structure',
        type: s.type,
        x: s.center.x,
        z: s.center.z,
        side: 'DEF',
        hp: 1000,
        maxHp: 1000,
        yaw: 0,
        state: 0,
      }),
    );
  const core = map.structures.find((s) => s.type === 'core');
  const extra: ViewEntity[] = core
    ? [
        mkEnt({
          kind: 'Structure',
          type: 'core',
          x: core.center.x,
          z: core.center.z,
          side: 'DEF',
          hp: 800,
          maxHp: 4000,
        }),
      ]
    : [];
  const areas = (['fireRain', 'oil', 'arrowRain', 'meteor', 'charge'] as const).map((t, i) =>
    mkEnt({ kind: 'AreaEffect', type: t, x: cc.x - 20 + i * 10, z: cc.z + 14, side: 'ATT' }),
  );
  const projectiles: { e: ViewEntity; t: number }[] = [];

  const y0 = (x: number, z: number): number =>
    sampleHeight(map, Math.max(0, Math.min(map.size, x)), Math.max(0, Math.min(map.size, z)));

  const events: SimEvent[] = [];
  let tick = 0;
  let lastTick = 0;
  let nextKill = 0;
  let nextWall = 0;
  let nextFx = 0;
  const wallHp = new Map<number, number>();
  let last = performance.now();
  const t0 = last;
  const times: number[] = [];
  // K10: every unit selected, each with two queued orders, a 150-slot ghost, worst-case lines.
  const tracker = new OrderTracker();
  const selTimes: number[] = [];
  const ghostSlots = Array.from({ length: UNITS }, (_, i) => ({
    x: cc.x - 40 + (i % 30) * 1.2,
    z: cc.z + 20 + Math.floor(i / 30) * 1.2,
    role: 'melee' as const,
  }));
  let ragdollsPeak = 0;
  let chunksPeak = 0;
  let particlesPeak = 0;
  let done = false;
  const out = document.createElement('div');
  out.setAttribute('data-testid', 'bench-result');
  out.className = 'app-bench-line';
  out.title = 'Click to copy';
  out.addEventListener('click', () => {
    void navigator.clipboard?.writeText(out.textContent ?? '').catch(() => undefined);
  });
  document.body.appendChild(out);
  let raf = 0;

  const frame = (): void => {
    const now = performance.now();
    const dt = now - last;
    last = now;
    const el = (now - t0) / 1000;
    if (el > warm && !done) times.push(dt);
    // Simulated "ticks" at 20 Hz.
    if (now - lastTick >= 50) {
      lastTick = now;
      tick++;
      for (const u of units) {
        u.e = {
          ...u.e,
          x: u.e.x + u.vx * 0.05,
          z: u.e.z + u.vz * 0.05,
          y: y0(u.e.x, u.e.z),
          yaw: Math.atan2(u.vx, u.vz),
        };
        if (u.e.x < 4 || u.e.z < 4 || u.e.x > map.size - 4 || u.e.z > map.size - 4) {
          u.vx = -u.vx;
          u.vz = -u.vz;
        }
      }
      if (now > nextKill) {
        nextKill = now + 280;
        const i = Math.floor(rnd() * units.length);
        const u = units[i]!;
        events.push({
          t: 'damage',
          id: u.e.id,
          sourceId: units[(i + 1) % units.length]!.e.id,
          amount: 20,
          x: u.e.x,
          z: u.e.z,
        });
        state.lastDamaged.set(u.e.id, now);
        events.push({
          t: 'death',
          id: u.e.id,
          cause: rnd() < 0.3 ? 'aoe' : 'melee',
          killerSide: 'ATT',
          impulse: { x: (rnd() - 0.5) * 8, y: 3, z: (rnd() - 0.5) * 8 },
        });
        units.splice(i, 1);
        spawnUnit();
      }
      if (now > nextWall) {
        nextWall = now + 450;
        const w = walls[Math.floor(rnd() * walls.length)]!;
        const hp = (wallHp.get(w.id) ?? 1000) - 340;
        const nhp = hp <= 0 ? 1000 : hp;
        const stage = hp <= 0 ? 0 : hp < 340 ? 2 : hp < 660 ? 1 : 0;
        wallHp.set(w.id, nhp);
        events.push({ t: 'damage', id: w.id, sourceId: 0, amount: 340, x: w.x, z: w.z });
        if (hp <= 0) {
          events.push({
            t: 'death',
            id: w.id,
            cause: 'melee',
            killerSide: 'ATT',
            structure: w.type,
            impulse: { x: 0, y: 0, z: 0 },
          });
          walls[walls.indexOf(w)] = { ...w, hp: 0, flags: 2, state: 2 };
          setTimeout(() => {
            const k = walls.findIndex((x) => x.id === w.id);
            if (k >= 0) walls[k] = { ...w, hp: 1000, flags: 0, state: 0 };
          }, 4000);
        } else {
          walls[walls.indexOf(w)] = { ...w, hp: nhp, state: stage };
          if (stage > 0) events.push({ t: 'structure_stage', id: w.id, stage });
        }
      }
      if (now > nextFx) {
        nextFx = now + 700;
        const x = cc.x + (rnd() - 0.5) * 50;
        const z = cc.z + (rnd() - 0.5) * 50;
        const pick = Math.floor(rnd() * 6);
        const ab = ['fireball', 'iceBlast', 'meteor', 'warCry', 'smokeBomb', 'arrowRain'][pick]!;
        events.push({
          t: 'hero_ability',
          heroId: toEntityId(0),
          ability: ab as 'fireball',
          x,
          y: 0,
          z,
          tx: x + 4,
          tz: z + 4,
        });
        events.push({ t: 'ability', ability: 'fireRain', x, z, targetId: 0 });
        const p = mkEnt({
          kind: 'Projectile',
          type: (['arrow', 'bolt', 'stone', 'magic'] as const)[pick % 4]!,
          x: cc.x - 30,
          z: cc.z + (rnd() - 0.5) * 30,
        });
        projectiles.push({ e: p, t: 0 });
      }
      for (const p of projectiles) {
        p.t += 0.05;
        p.e = { ...p.e, x: p.e.x + 1.8, y: 4 + Math.sin(p.t * 2) * 2, z: p.e.z, yaw: Math.PI / 2 };
      }
      while (projectiles.length > 12) projectiles.shift();
      const all = [
        ...units.map((u) => u.e),
        ...walls,
        ...extra,
        ...areas,
        ...projectiles.map((p) => p.e),
      ];
      state.latest = new Map(all.map((e) => [e.id, e]));
      state.interp.push(tick, all, now);
      if (events.length) {
        r.battle.onEvents(events.splice(0), now);
      }
    }
    r.applyCamera({ x: cc.x, z: cc.z, height: 55, yaw: 0 });
    // K10: the selection / order-line / ghost work of a commander frame with 150 selected units.
    r.entities.selected = new Set(units.map((u) => u.e.id));
    const ord = units.map((u, i) => ({ ...u.e, ord: { kind: 1, id: 7, queued: 1, target: 0 }, i }));
    for (const u of ord) {
      tracker.record(
        [u.id],
        { id: 7, kind: 'move', points: [{ x: cc.x + u.i, z: cc.z }], targetId: 0 },
        false,
      );
      tracker.record(
        [u.id],
        { id: 8, kind: 'fight', points: [{ x: cc.x, z: cc.z + u.i }], targetId: 0 },
        true,
      );
    }
    const ts = performance.now();
    r.overlays.setOrderLines(buildOrderLines(ord, tracker, () => null, Infinity));
    r.overlays.setFormationGhost({
      p0: { x: cc.x - 40, z: cc.z + 20 },
      p1: { x: cc.x - 4, z: cc.z + 20 },
      preset: 'line',
      slots: ghostSlots,
    });
    const sel0 = performance.now() - ts;
    r.render(state, now);
    if (el > warm && !done) {
      const c = r.overlays.cost;
      selTimes.push(sel0 + c.rings);
    }
    const l = r.battle.live;
    ragdollsPeak = Math.max(ragdollsPeak, l.ragdolls);
    chunksPeak = Math.max(chunksPeak, l.chunks);
    particlesPeak = Math.max(particlesPeak, l.particles);
    if (!done && el > warm + secs) {
      done = true;
      const s = [...times].sort((a, b) => a - b);
      const info = r.renderer.info.render;
      const gl = r.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      const base = {
        level: getGfxLevel(),
        frames: s.length,
        avgMs: s.reduce((a, b) => a + b, 0) / Math.max(1, s.length),
        p50Ms: percentile(s, 0.5),
        p95Ms: percentile(s, 0.95),
        maxMs: s[s.length - 1] ?? 0,
        draws: info.calls,
        triangles: info.triangles,
      };
      const line = formatBenchLine({
        ...base,
        width: gl.drawingBufferWidth,
        height: gl.drawingBufferHeight,
        gpu,
      });
      const ss = [...selTimes].sort((a, b) => a - b);
      const selectionAvgMs = ss.reduce((a, b) => a + b, 0) / Math.max(1, ss.length);
      const selectionP95Ms = percentile(ss, 0.95);
      const res: BenchResult = {
        ...base,
        ragdollsPeak,
        chunksPeak,
        particlesPeak,
        selectionAvgMs,
        selectionP95Ms,
        line: `${line} K10(select+lines+ghost,150)=${selectionAvgMs.toFixed(2)}ms avg / ${selectionP95Ms.toFixed(2)}ms p95`,
      };
      window.__bench = res;
      out.textContent = res.line;
      console.log(res.line);
    } else if (!done) {
      out.textContent = `bench ${getGfxLevel()} … ${Math.max(0, warm + secs - el).toFixed(0)} s`;
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return {
    dispose() {
      cancelAnimationFrame(raf);
      out.remove();
      r.dispose();
      delete window.__bench;
    },
  };
}

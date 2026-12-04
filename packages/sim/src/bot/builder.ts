import {
  BLACKFOREST,
  BUILDINGS,
  STRUCTURE_STATS,
  Zone,
  footprintRect,
  getBuiltMap,
  isBuildingType,
  staticPlacement,
  type BuildingType,
  type BuiltMap,
  type Command,
  type CommandResult,
  type PlaceableType,
  type Rect,
} from '@siege/shared';
import { secondsToTicks } from '../time';
import type { BuildStep } from './buildOrders';
import type { BotContext } from './context';

/**
 * Building manager shared by both bot brains (v1.1 §7, C3-1). It walks a build order (data in
 * `buildOrders.ts`), picks a free, statically valid anchor cell near the step's preferred spot
 * and sends `place`. It knows the gold a due step still needs (`reserve`), so the brain does not
 * spend that gold on units first, and re-queues economy / production buildings that were lost.
 */

const GAP = 1;
/** A due step stops reserving gold after this many seconds of being unaffordable. */
const PATIENCE = 120;
/** Gold for the next build step is kept free from units this many seconds ahead of its time. */
const RESERVE_AHEAD = 40;
/** A rejected anchor (units in the way, ...) is not tried again for this long. */
const RETRY_AFTER = 15;
/** A building missing from the view this long after it was placed is considered lost. */
const LOST_AFTER = 6;

const ATT_NEAR = [
  { x: 232, z: 108 },
  { x: 232, z: 148 },
];
const DEFAULT_NEAR: Partial<Record<BuildingType, { x: number; z: number }>> = {
  lumberCamp: { x: 192, z: 112 },
  market: { x: 166, z: 128 },
  treasury: { x: 118, z: 150 },
};
const DEF_NEAR = { x: 112, z: 128 };

let cachedMap: BuiltMap | null = null;
const anchorCache = new Map<BuildingType, { x: number; z: number }[]>();

/** All statically valid anchor cells (rotation 0) of a building type, in cell order. */
function staticAnchors(type: BuildingType): { x: number; z: number }[] {
  const hit = anchorCache.get(type);
  if (hit) return hit;
  cachedMap ??= getBuiltMap(BLACKFOREST.id);
  const map = cachedMap;
  const N = map.size;
  const zones = BUILDINGS[type].zones;
  const out: { x: number; z: number }[] = [];
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      if (!(map.zones[z * N + x]! & zones)) continue;
      if (staticPlacement(map, type, x, z, 0).ok) out.push({ x, z });
    }
  }
  anchorCache.set(type, out);
  return out;
}

const overlaps = (a: Rect, b: Rect): boolean =>
  a.x0 - GAP < b.x1 && a.x1 + GAP > b.x0 && a.z0 - GAP < b.z1 && a.z1 + GAP > b.z0;

/** Footprints of the start buildings, which are not in the static zones' occupancy. */
const START_RECTS: Rect[] = (Object.keys(BUILDINGS) as BuildingType[])
  .filter((t) => BUILDINGS[t].start && BUILDINGS[t].startCell)
  .map((t) => footprintRect(t, BUILDINGS[t].startCell!.x, BUILDINGS[t].startCell!.z, 0));

export class Builder {
  private steps: readonly BuildStep[] = [];
  private done: boolean[] = [];
  private battleStart = -1;
  private failed = new Map<string, number>();
  private rects: Rect[] = [];
  private reserved: Rect[] = [];
  private pending: { idx: number; rect: Rect; key: string } | null = null;
  private lostSince = new Map<BuildingType, number>();
  private round = -1;
  private baseCount = 0;

  /** Starts a round with a build order; `reserved` footprints are kept free (layouts). */
  reset(steps: readonly BuildStep[], reserved: readonly Rect[] = []): void {
    this.steps = steps;
    this.done = steps.map(() => false);
    this.battleStart = -1;
    this.failed.clear();
    this.rects = [];
    this.reserved = [...reserved];
    this.pending = null;
    this.lostSince.clear();
    this.baseCount = 0;
  }

  /** Call once per think with the brain's context; resets itself on a new round. */
  sync(ctx: BotContext, steps: readonly BuildStep[], reserved: readonly Rect[] = []): void {
    if (ctx.cur.round !== this.round) {
      this.round = ctx.cur.round;
      this.reset(steps, reserved);
    }
    if (this.battleStart < 0 && ctx.cur.phase === 'BATTLE') this.battleStart = ctx.tick;
  }

  /** Seconds since BATTLE began (-1 in PREP). */
  private elapsed(ctx: BotContext): number {
    return this.battleStart < 0 ? -1 : (ctx.tick - this.battleStart) / secondsToTicks(1);
  }

  private count(ctx: BotContext, type: BuildingType): number {
    let n = 0;
    for (const e of ctx.cur.entities) {
      if (e.side === ctx.cur.side && e.kind === 'Structure' && e.type === type && e.hp > 0) n++;
    }
    return n;
  }

  private requirementMet(ctx: BotContext, type: BuildingType): boolean {
    const req = BUILDINGS[type].requires;
    return req === null || ctx.cur.tech.includes(req);
  }

  /** First step that is due and placeable (strict order, requirements may be skipped over). */
  private candidate(ctx: BotContext): number {
    const t = this.elapsed(ctx);
    for (let i = 0; i < this.steps.length; i++) {
      if (this.done[i]) continue;
      const st = this.steps[i]!;
      if (st.at > Math.max(t, 0)) return -1;
      if (this.requirementMet(ctx, st.type)) return i;
    }
    return -1;
  }

  /** First undone step (requirements met) that falls due within `RESERVE_AHEAD` s, else -1. */
  private upcoming(ctx: BotContext): number {
    const t = Math.max(this.elapsed(ctx), 0);
    for (let i = 0; i < this.steps.length; i++) {
      if (this.done[i]) continue;
      const st = this.steps[i]!;
      if (st.at > t + RESERVE_AHEAD) return -1;
      if (this.requirementMet(ctx, st.type)) return i;
    }
    return -1;
  }

  /** Gold a due step still needs (units must not eat it), 0 when none or stale. */
  reserve(ctx: BotContext): number {
    let i = this.candidate(ctx);
    if (i < 0) i = this.upcoming(ctx);
    if (i < 0) return 0;
    const st = this.steps[i]!;
    if (this.elapsed(ctx) - Math.max(st.at, 0) > PATIENCE) return 0;
    return BUILDINGS[st.type].cost;
  }

  /**
   * PREP steps (`at <= 0`) still to place that the bot can pay now. There is no income in PREP,
   * so a step it cannot pay waits for the battle instead of holding up `ready`.
   */
  prepPending(gold: number): number {
    return this.steps.reduce(
      (n, st, i) => n + (st.at <= 0 && !this.done[i] && BUILDINGS[st.type].cost <= gold ? 1 : 0),
      0,
    );
  }

  /** Re-queues lost economy / production buildings (destroyed in the round). */
  private restore(ctx: BotContext): void {
    const types = new Set<BuildingType>();
    for (const st of this.steps) types.add(st.type);
    for (const type of types) {
      if (BUILDINGS[type].start) continue;
      const placed = this.steps.reduce(
        (n, st, i) => n + (st.type === type && this.done[i] ? 1 : 0),
        0,
      );
      if (placed === 0 || this.count(ctx, type) >= placed) {
        this.lostSince.delete(type);
        continue;
      }
      const since = this.lostSince.get(type) ?? ctx.tick;
      this.lostSince.set(type, since);
      if (ctx.tick - since < secondsToTicks(LOST_AFTER)) continue;
      // The latest placed step of the type is due again.
      for (let i = this.steps.length - 1; i >= 0; i--) {
        if (this.steps[i]!.type === type && this.done[i]) {
          this.done[i] = false;
          break;
        }
      }
      this.lostSince.delete(type);
    }
  }

  next(ctx: BotContext): Command | null {
    const v = ctx.cur;
    if (v.phase !== 'PREP' && v.phase !== 'BATTLE') return null;
    if (v.phase === 'BATTLE') this.restore(ctx);
    const i = this.candidate(ctx);
    if (i < 0) return null;
    const st = this.steps[i]!;
    const def = BUILDINGS[st.type];
    if (def.limit > 0 && this.count(ctx, st.type) >= def.limit) {
      this.done[i] = true;
      return null;
    }
    if (v.gold < def.cost) return null;
    const cell = this.anchor(ctx, st);
    if (!cell) {
      this.done[i] = true;
      return null;
    }
    const rect = footprintRect(st.type, cell.x, cell.z, 0);
    this.pending = { idx: i, rect, key: `${st.type}@${cell.x},${cell.z}` };
    return { t: 'place', structureType: st.type, cell, rot: 0 };
  }

  private anchor(ctx: BotContext, st: BuildStep): { x: number; z: number } | null {
    const side = ctx.cur.side;
    const occupied: Rect[] = [...START_RECTS, ...this.rects, ...this.reserved];
    for (const e of ctx.cur.entities) {
      // Units standing on the footprint reject the placement (`units`): keep clear of them.
      if (e.kind === 'Unit' || e.kind === 'Hero') {
        occupied.push({ x0: e.x - 1, z0: e.z - 1, x1: e.x + 1, z1: e.z + 1 });
        continue;
      }
      if (e.side !== side || e.kind !== 'Structure') continue;
      const fp = isBuildingType(e.type)
        ? BUILDINGS[e.type].footprint
        : (STRUCTURE_STATS as Partial<Record<string, { footprint: readonly [number, number] }>>)[
            e.type
          ]?.footprint;
      if (!fp) continue;
      const h = Math.max(fp[0], fp[1]) / 2;
      occupied.push({ x0: e.x - h, z0: e.z - h, x1: e.x + h, z1: e.z + h });
    }
    let near = st.near ?? DEFAULT_NEAR[st.type];
    if (!near) {
      if (side === 'DEF') near = DEF_NEAR;
      else near = ATT_NEAR[this.baseCount % ATT_NEAR.length]!;
    }
    const now = ctx.tick;
    let best: { x: number; z: number } | null = null;
    let bd = Infinity;
    for (const c of staticAnchors(st.type)) {
      const d = Math.hypot(c.x - near.x, c.z - near.z);
      if (d >= bd) continue;
      const key = `${st.type}@${c.x},${c.z}`;
      if ((this.failed.get(key) ?? -1) > now) continue;
      const r = footprintRect(st.type, c.x, c.z, 0);
      if (occupied.some((o) => overlaps(r, o))) continue;
      best = c;
      bd = d;
    }
    return best;
  }

  /** Keeps a footprint free (a structure placed by the brain itself, e.g. a layout tower). */
  note(type: PlaceableType, cell: { x: number; z: number }, rot: number): void {
    this.rects.push(footprintRect(type, cell.x, cell.z, rot));
  }

  onResult(cmd: Command, res: CommandResult, tick: number): void {
    if (cmd.t !== 'place') return;
    const p = this.pending;
    this.pending = null;
    if (res.ok) {
      if (isBuildingType(cmd.structureType)) {
        if (p && this.steps[p.idx]?.type === cmd.structureType) {
          this.done[p.idx] = true;
          this.rects.push(p.rect);
          if (BUILDINGS[cmd.structureType].zones & Zone.ATT_BASE) this.baseCount++;
        }
      } else {
        this.note(cmd.structureType, cmd.cell, cmd.rot);
      }
      return;
    }
    if (!p || !isBuildingType(cmd.structureType)) return;
    switch (res.reason) {
      case 'gold':
        break;
      case 'units':
      case 'occupied':
      case 'blocked':
      case 'stairs':
      case 'cellar_exit':
        this.failed.set(p.key, tick + secondsToTicks(RETRY_AFTER));
        break;
      default:
        // limit, locked, zone, requires, overtime, phase: this step cannot be placed.
        this.done[p.idx] = true;
    }
  }
}

/** Footprints of layout items (kept free from economy buildings). */
export function layoutRects(
  items: readonly { type: PlaceableType; cell: { x: number; z: number }; rot: number }[],
): Rect[] {
  return items.map((i) => footprintRect(i.type, i.cell.x, i.cell.z, i.rot));
}

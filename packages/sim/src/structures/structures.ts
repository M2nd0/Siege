import {
  STRUCTURE_STAGE_THRESHOLDS,
  STRUCTURE_STATS,
  WALLWALK_BASTION,
  type Layer,
  type Rect,
  type Side,
  type StructureType,
} from '@siege/shared';
import { onStructureDestroyed, onUnitKilled } from '../combat/hooks';
import { TerrainFlag } from '../nav/grid';
import type { StructureEntity, UnitEntity } from '../world/entities';
import type { DeathCause } from '../world/events';
import type { World } from '../world/world';

export interface CreateStructureOpts {
  mapKey?: string;
  wallWalk?: boolean;
  height?: number;
  layer?: Layer;
  rot?: number;
}

/** Creates a structure entity and marks its blocking cells in the nav grid (TECH_PLAN §5.5). */
export function createStructure(
  world: World,
  type: StructureType,
  side: Side,
  cells: readonly number[],
  rect: Rect,
  opts: CreateStructureOpts = {},
): StructureEntity {
  const st = STRUCTURE_STATS[type];
  const layer = opts.layer ?? 0;
  const s: StructureEntity = {
    id: world.ids.next(),
    kind: 'Structure',
    type,
    side,
    pos: { x: (rect.x0 + rect.x1) / 2, y: 0, z: (rect.z0 + rect.z1) / 2 },
    rot: opts.rot ?? 0,
    hp: st.hp,
    maxHp: st.hp,
    layer,
    flags: 0,
    alive: true,
    cells: cells.slice(),
    rect: { ...rect },
    height: opts.height ?? st.height,
    destructible: st.destructible,
    blocks: st.blocks,
    gate: st.gate,
    open: false,
    rubble: false,
    aggroTarget: st.aggroTarget,
    mapKey: opts.mapKey ?? null,
    wallWalk: opts.wallWalk ?? false,
    armor: 0,
    statuses: {},
    stage: 0,
    invested: 0,
    upgrades: [],
    hiddenFromAtt: st.hidden === 'always' || (st.hidden === 'offWall' && layer !== 1),
    revealedToAtt: false,
    turret: st.damage > 0 && st.range > 0 ? { targetId: 0, nextAttackTick: 0 } : null,
    trap: st.trap
      ? {
          charges: st.trap.charges > 0 ? st.trap.charges : Infinity,
          readyTick: 0,
          inside: [],
          disabledUntil: 0,
        }
      : null,
    repair: null,
    rebuild: null,
    train: null,
    attachedTo: 0,
    rally: null,
    readyTick: 0,
    openUntil: -1,
    construction: null,
    lastHitTick: -1e9,
  };
  if (layer === 1) s.pos.y = world.nav.wallWalkHeight;
  world.entities.set(s.id, s);
  world.techVersion++;
  if (s.blocks) world.nav.setStructureCells(layer, s.cells, s.id);
  return s;
}

/** Visual damage stage from the HP fraction: 0 (100–66 %), 1 (66–33 %), 2 (33–0 %). */
export function damageStage(hp: number, maxHp: number): number {
  const f = maxHp > 0 ? hp / maxHp : 0;
  let stage = 0;
  for (const t of STRUCTURE_STAGE_THRESHOLDS) if (f < t) stage++;
  return stage;
}

/** Updates the stage after HP changed and emits `structure_stage` on change. */
export function updateStage(world: World, s: StructureEntity): void {
  const stage = damageStage(s.hp, s.maxHp);
  if (stage !== s.stage) {
    s.stage = stage;
    world.events.push({ t: 'structure_stage', id: s.id, stage });
  }
}

/** Point-to-rect distance on the X/Z plane (0 inside). */
export function distToRect(x: number, z: number, r: Rect): number {
  const dx = x < r.x0 ? r.x0 - x : x > r.x1 ? x - r.x1 : 0;
  const dz = z < r.z0 ? r.z0 - z : z > r.z1 ? z - r.z1 : 0;
  return Math.sqrt(dx * dx + dz * dz);
}

/** Closest point of a rect to (x,z). */
export function closestOnRect(x: number, z: number, r: Rect): { x: number; z: number } {
  return {
    x: x < r.x0 ? r.x0 : x > r.x1 ? r.x1 : x,
    z: z < r.z0 ? r.z0 : z > r.z1 ? r.z1 : z,
  };
}

/** Structure can currently be attacked. */
export const isStructureTargetable = (s: StructureEntity): boolean =>
  s.alive && !s.rubble && s.destructible;

/** A live wall archer bound to this structure (2026-12-11). */
export function hasWallArcher(world: World, s: StructureEntity): boolean {
  for (const e of world.entities.values()) {
    if (e.kind === 'Unit' && e.alive && e.anchorId === s.id) return true;
  }
  return false;
}

/** Kills the wall archers bound to a wall that fell or was sold (2026-12-11). */
export function releaseWallArchers(
  world: World,
  s: StructureEntity,
  killerSide: Side | null,
  cause: DeathCause,
): void {
  const bound: UnitEntity[] = [];
  for (const e of world.entities.values()) {
    if (e.kind === 'Unit' && e.alive && e.anchorId === s.id) bound.push(e);
  }
  for (const u of bound) {
    u.alive = false;
    u.hp = 0;
    u.anchorId = 0;
    world.events.push({
      t: 'death',
      id: u.id,
      cause,
      killerSide,
      impulse: { x: 0, y: 0, z: 0 },
    });
    onUnitKilled(world, u, killerSide);
  }
}

/**
 * Destroys a structure (TECH_PLAN §5.3 breach, §5.5). Map walls and gates become passable
 * rubble (speed ×0.7) and stay as entities for rebuild; built structures are removed.
 */
export function destroyStructure(
  world: World,
  s: StructureEntity,
  killerSide: Side | null,
  cause: DeathCause,
): void {
  if (s.rubble || !s.alive) return;
  world.techVersion++;
  s.hp = 0;
  updateStage(world, s);
  const nav = world.nav;
  if (s.blocks) nav.setStructureCells(s.layer, s.cells, 0);
  if (s.type === 'pontoon') restoreMoat(world, s);
  world.events.push({
    t: 'death',
    id: s.id,
    cause,
    killerSide,
    structure: s.type,
    impulse: { x: 0, y: 0, z: 0 },
  });
  onStructureDestroyed(world, s, killerSide);
  releaseWallArchers(world, s, killerSide, cause);
  if (s.mapKey !== null) {
    s.rubble = true;
    if (s.type === 'core') {
      world.coreDestroyed = true;
      return;
    }
    for (const c of s.cells) nav.terrain[c]! |= TerrainFlag.RUBBLE;
    if (s.wallWalk) {
      // Nothing left to stand on above a breached segment (bastion corners remain).
      for (const c of s.cells) {
        if (world.map.wallWalkOwner[c] !== WALLWALK_BASTION) nav.walkable[nav.n + c] = 0;
      }
    }
    nav.terrainChanged();
    world.events.push({ t: 'breach', id: s.id });
  } else {
    s.alive = false;
  }
  nav.markDirty();
}

/** Opens or closes a gate (sabotage). Open gates are passable for both sides. */
export function setGateOpen(world: World, s: StructureEntity, open: boolean): void {
  if (!s.gate || s.open === open) return;
  s.open = open;
  world.nav.markDirty();
}

/** Removes a built structure without a death event (sell / move in PREP). */
export function removeStructure(world: World, s: StructureEntity): void {
  if (s.type === 'pontoon' && s.alive) restoreMoat(world, s);
  if (s.blocks && !s.rubble) world.nav.setStructureCells(s.layer, s.cells, 0);
  s.alive = false;
  world.techVersion++;
  world.nav.markDirty();
}

/** The moat cells of a sunk or destroyed pontoon bridge turn back into water. */
function restoreMoat(world: World, s: StructureEntity): void {
  for (const c of s.cells) world.nav.terrain[c]! |= TerrainFlag.MOAT;
  world.nav.terrainChanged();
}

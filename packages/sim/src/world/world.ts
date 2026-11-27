import {
  createRng,
  EntityIdAllocator,
  getBuiltMap,
  NAV,
  type BuiltMap,
  type EntityId,
  type Phase,
  type Rng,
} from '@siege/shared';
import { FlowField } from '../nav/flowfield';
import { NavGrid } from '../nav/grid';
import { createStructure } from '../structures/structures';
import type { Entity, StructureEntity, UnitEntity } from './entities';
import type { SimEvent } from './events';
import { SpatialHash } from './spatial';

export interface WorldConfig {
  seed: number;
  mapId?: string;
  /** Monotonic clock in ms for timing logs (performance.now in hosts). */
  clock?: () => number;
}

/** Authoritative world state (TECH_PLAN §5.1). Economy, waves, tunnels and fog arrive in P2/P3. */
export interface World {
  tick: number;
  phase: Phase;
  rng: Rng;
  ids: EntityIdAllocator;
  map: BuiltMap;
  /** All entities in id order (insertion order = id order). */
  entities: Map<EntityId, Entity>;
  nav: NavGrid;
  /** FF_ATT_CORE (TECH_PLAN §5.3). */
  ffAttCore: FlowField;
  ffLastTick: number;
  coreId: EntityId;
  coreDestroyed: boolean;
  events: SimEvent[];
  /** Units by position, rebuilt each tick. */
  grid: SpatialHash;
  /** Alive units in id order for the current tick. */
  units: UnitEntity[];
  clock: () => number;
}

export function createWorld(cfg: WorldConfig): World {
  const map = getBuiltMap(cfg.mapId ?? 'blackforest');
  const entities = new Map<EntityId, Entity>();
  const nav = new NavGrid(map, entities);
  const world: World = {
    tick: 0,
    phase: 'BATTLE',
    rng: createRng(cfg.seed),
    ids: new EntityIdAllocator(1),
    map,
    entities,
    nav,
    ffAttCore: new FlowField(nav, 'ATT'),
    ffLastTick: -Infinity,
    coreId: 0 as EntityId,
    coreDestroyed: false,
    events: [],
    grid: new SpatialHash(map.size, NAV.separationCellSize),
    units: [],
    clock: cfg.clock ?? (() => 0),
  };
  for (const def of map.structures) {
    const s = createStructure(world, def.type, 'DEF', def.cells, def.rect, {
      mapKey: def.key,
      wallWalk: def.wallWalk,
      height: def.height,
    });
    if (def.type === 'core') world.coreId = s.id;
  }
  for (const st of map.stairs) {
    nav.addLink(st.ground, nav.n + st.wall, 'stairs');
    nav.addLink(nav.n + st.wall, st.ground, 'stairs');
  }
  recomputeFlowFields(world);
  return world;
}

export function getCore(world: World): StructureEntity {
  return world.entities.get(world.coreId) as StructureEntity;
}

/** Seeds of FF_ATT_CORE: the core footprint. */
export function coreSeeds(world: World): number[] {
  return getCore(world).cells.slice();
}

export function recomputeFlowFields(world: World): void {
  world.ffAttCore.compute(coreSeeds(world), world.clock);
  world.nav.dirty = false;
  world.ffLastTick = world.tick;
}

/** Recomputes FF_ATT_CORE when dirty, at most once per `recomputeMinTicks` (TECH_PLAN §5.3). */
export function updateNav(world: World): void {
  if (world.nav.dirty && world.tick - world.ffLastTick >= NAV.recomputeMinTicks) {
    recomputeFlowFields(world);
  }
}

export function addEntity<T extends Entity>(world: World, e: T): T {
  world.entities.set(e.id, e);
  return e;
}

export function emit(world: World, ev: SimEvent): void {
  world.events.push(ev);
}

export function drainEvents(world: World): SimEvent[] {
  const out = world.events;
  world.events = [];
  return out;
}

/** Removes dead entities. Destroyed map structures stay alive as rubble (rebuildable). */
export function cleanupDead(world: World): void {
  for (const [id, e] of world.entities) if (!e.alive) world.entities.delete(id);
}

export function collectUnits(world: World): UnitEntity[] {
  const out: UnitEntity[] = [];
  for (const e of world.entities.values()) if (e.kind === 'Unit' && e.alive) out.push(e);
  return out;
}

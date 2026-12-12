import {
  createRng,
  EntityIdAllocator,
  getBuiltMap,
  NAV,
  buildMapDocument,
  type BuiltMap,
  type EntityId,
  type MapDocument,
  type Phase,
  type PlayerIdx,
  type Rng,
  type Side,
} from '@siege/shared';
import { newAbilities, type AbilitiesState } from '../abilities/abilities';
import { newEconomy, type EconomyState } from '../economy/economy';
import { newQueue, type QueueState } from '../economy/queue';
import { Visibility } from '../fog/visibility';
import { newReveal, type RevealState } from '../fog/reveal';
import { newTunnel, type TunnelState } from '../tunnel/tunnel';
import { newWaves, type WavesState } from '../waves/waves';
import { FlowField } from '../nav/flowfield';
import { GoalFields, NavQueries, type BlockedEntry, type MoveStats } from '../nav/goalFields';
import { NavGrid } from '../nav/grid';
import { createStructure } from '../structures/structures';
import { spawnStartBuildings } from '../economy/tech';
import { newHeroes, type HeroesState } from '../hero/state';
import type { Entity, HeroEntity, StructureEntity, UnitEntity } from './entities';
import type { SimEvent } from './events';
import { SpatialHash } from './spatial';

export interface WorldConfig {
  seed: number;
  mapId?: string;
  /** A map document to play instead of the registered map `mapId` (editor playtest, workshop). */
  mapDoc?: MapDocument;
  /** Monotonic clock in ms for timing logs (performance.now in hosts). */
  clock?: () => number;
  /** Match-level state carried into a new round (TECH_PLAN §5.11): ids are never reused. */
  ids?: EntityIdAllocator;
  startTick?: number;
  phase?: Phase;
  sideOf?: Record<PlayerIdx, Side>;
  templates?: WavesState['templates'];
  /** v1.1 tech tree (§4): start buildings + tech locks; default on. Legacy unit tests turn it off. */
  techLocks?: boolean;
  /** Units that stand in the moat die (default on). Legacy movement tests turn it off. */
  drowning?: boolean;
}

/** Authoritative world state (TECH_PLAN §5.1). */
export interface World {
  tick: number;
  phase: Phase;
  /** Side of each player this round (TECH_PLAN §5.11; set by the round logic in P3). */
  sideOf: Record<PlayerIdx, Side>;
  rng: Rng;
  ids: EntityIdAllocator;
  map: BuiltMap;
  /** All entities in id order (insertion order = id order). */
  entities: Map<EntityId, Entity>;
  nav: NavGrid;
  /** FF_ATT_CORE (TECH_PLAN §5.3). */
  ffAttCore: FlowField;
  /** Goal-cell flow fields and nav queries for unit orders (UNIT_CONTROL v1.2 M1). */
  goalFields: GoalFields;
  navq: NavQueries;
  moveStats: MoveStats;
  /** Last `blocked` movement results, newest last (max 20; debug overlay). */
  blockedLog: BlockedEntry[];
  /** Next unit-order id (one per command, UNIT_CONTROL v1.2 O3/O4). */
  nextOrderId: number;
  ffLastTick: number;
  coreId: EntityId;
  coreDestroyed: boolean;
  events: SimEvent[];
  /** Units by position, rebuilt each tick. */
  grid: SpatialHash;
  /** Alive units in id order for the current tick. */
  units: UnitEntity[];
  /** Hero slots per player (TECH_PLAN §7). */
  heroes: HeroesState;
  /** Alive heroes in id order, refreshed by the hero update and on spawn. */
  heroList: HeroEntity[];
  economy: Record<Side, EconomyState>;
  /** Purchase queue (v1.1 §3.3). */
  queue: QueueState;
  waves: WavesState;
  tunnel: TunnelState;
  abilities: AbilitiesState;
  /** v1.1 §4: units, structures and abilities need their unlocking building. */
  techLocks: boolean;
  /** Units that stand in the moat die. */
  drowning: boolean;
  /** Tick from which the next "camp under attack" alarm may fire (v1.1 §5.3). */
  campAlarmTick: number;
  /** Bumped when structures appear, die or finish construction (tech state cache key). */
  techVersion: number;
  techCache: { version: number; ATT: Set<string>; DEF: Set<string> } | null;
  /** Per-side visible cells (TECH_PLAN §5.10). */
  vis: Visibility;
  /** Hidden DEF entities ATT has revealed this round (TECH_PLAN §5.10). */
  reveal: RevealState;
  clock: () => number;
}

export function createWorld(cfg: WorldConfig): World {
  const map = cfg.mapDoc ? buildMapDocument(cfg.mapDoc) : getBuiltMap(cfg.mapId ?? 'blackforest');
  const entities = new Map<EntityId, Entity>();
  const nav = new NavGrid(map, entities);
  const navq = new NavQueries(nav);
  const goalFields = new GoalFields(nav, navq);
  const world: World = {
    tick: cfg.startTick ?? 0,
    phase: cfg.phase ?? 'BATTLE',
    sideOf: cfg.sideOf ? { ...cfg.sideOf } : { 0: 'ATT', 1: 'DEF' },
    rng: createRng(cfg.seed),
    ids: cfg.ids ?? new EntityIdAllocator(1),
    map,
    entities,
    nav,
    ffAttCore: new FlowField(nav, 'ATT'),
    goalFields,
    navq,
    moveStats: goalFields.stats,
    blockedLog: [],
    nextOrderId: 1,
    ffLastTick: -Infinity,
    coreId: 0 as EntityId,
    coreDestroyed: false,
    events: [],
    grid: new SpatialHash(map.size, NAV.separationCellSize),
    units: [],
    heroes: newHeroes(),
    heroList: [],
    economy: { ATT: newEconomy('ATT'), DEF: newEconomy('DEF') },
    queue: newQueue(),
    waves: newWaves(cfg.templates),
    // The tunnel exit is random per round; its own seed keeps the match rng sequence unchanged.
    tunnel: newTunnel(map, createRng(cfg.seed ^ 0x51ec)),
    abilities: newAbilities(),
    techLocks: cfg.techLocks ?? true,
    drowning: cfg.drowning ?? true,
    campAlarmTick: 0,
    techVersion: 0,
    techCache: null,
    vis: new Visibility(map),
    reveal: newReveal(),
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
  if (world.techLocks) spawnStartBuildings(world);
  for (const st of map.stairs) {
    nav.addLink(st.ground, nav.n + st.wall, 'stairs');
    nav.addLink(nav.n + st.wall, st.ground, 'stairs');
  }
  recomputeFlowFields(world);
  world.vis.compute(world);
  return world;
}

/** Player currently on `side`. */
export function playerOf(world: World, side: Side): PlayerIdx {
  return world.sideOf[0] === side ? 0 : 1;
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
  for (const e of world.entities.values()) {
    if (e.kind === 'Unit' && e.alive && !e.underground) out.push(e);
  }
  return out;
}

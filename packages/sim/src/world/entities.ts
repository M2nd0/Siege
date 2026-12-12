import type {
  EntityId,
  HeroClass,
  Layer,
  PlayerIdx,
  ProjectileType,
  Rect,
  RouteId,
  Side,
  StructureType,
  TargetPriority,
  UnitType,
  UpgradeId,
  Vec2,
  Vec3,
} from '@siege/shared';
import type { AreaEffectKind } from '@siege/shared';
import type { HitSource } from '../combat/damage';
import type { StatusSet } from '../combat/status';
import type { HeroBody } from '../hero/controller';

export type EntityKind = 'Unit' | 'Hero' | 'Structure' | 'Projectile' | 'AreaEffect';

/** Fields every entity has (TECH_PLAN §5.1). */
export interface EntityBase {
  id: EntityId;
  kind: EntityKind;
  side: Side;
  pos: Vec3;
  /** Yaw in radians (0 = +Z). */
  rot: number;
  hp: number;
  maxHp: number;
  layer: Layer;
  flags: number;
  alive: boolean;
}

/** Resolved attack parameters of a unit, in ticks where applicable. */
export interface AttackProfile {
  kind: 'melee' | 'ranged';
  damage: number;
  intervalTicks: number;
  range: number;
  minRange: number;
  aggroRange: number;
  projectile: ProjectileType | null;
  aoeRadius: number;
  vsStructures: number;
  vsUnits: number;
  /** Extra range on the wall-walk (crossbowman). */
  wallWalkRangeBonus: number;
  /** Ram: structures only. */
  structuresOnly: boolean;
  /** Catapult: auto-targets the nearest structure in range. */
  prefersStructures: boolean;
  /** Catapult: never targets or damages the core. */
  ignoresCore: boolean;
  priority: readonly TargetPriority[];
}

export interface CombatState {
  targetId: EntityId | 0;
  /** Commander attack-target order: keep this target. */
  forced: boolean;
  nextAttackTick: number;
  /** Pending melee hit: tick it lands, -1 = none. */
  windupEndTick: number;
  windupTargetId: EntityId | 0;
  /** Tick of the last attack (sniper stealth), -1e9 = never. */
  lastAttackTick: number;
  /** Last time this unit was hit, and by whom (returnFire stance, guard defence). */
  lastHitTick: number;
  lastHitBy: EntityId | 0;
  /** U4 C2: tick the current target was taken (no-flicker rule). */
  acquiredTick: number;
  /** U4 C3: where the unit started engaging (leash anchor); `anchorSet` false = none. */
  anchorX: number;
  anchorZ: number;
  anchorSet: boolean;
  /** Walking back to the anchor after a leash break (idle units). */
  returning: boolean;
  /** Target dropped by leash / stall / full slots, ignored until `ignoreUntil`. */
  ignoreId: EntityId | 0;
  ignoreUntil: number;
  /** C3/C4 stall watch: last check tick and reach then. */
  stallTick: number;
  stallReach: number;
  /** C4 melee slot on `slotTargetId`: ring and index on it; -1 ring = none. */
  slotTargetId: EntityId | 0;
  slotRing: number;
  slotIdx: number;
  slotTryTick: number;
  /** C4 progress towards the slot: last check tick, distance then, a slot given up on. */
  slotCheckTick: number;
  slotCheckDist: number;
  slotBad: number;
  /** C6: no movement until this tick (backswing). */
  recoverUntil: number;
}

/**
 * Movement modes. `arrived`: a wave unit reached the end of its route and waits for the wave
 * controller (TECH_PLAN §5.7) to give it the next leg.
 */
export type MoveMode = 'idle' | 'route' | 'flow' | 'path' | 'goal' | 'hold' | 'arrived';

export interface LinkTravel {
  linkId: number;
  startTick: number;
  endTick: number;
  from: Vec3;
  to: Vec3;
  toLayer: Layer;
}

/** Goal-field move order of one unit (UNIT_CONTROL v1.2 M1, M5). */
export interface GoalOrder {
  /** Goal cell of the shared field (ground layer node = cell index). */
  cell: number;
  /** The unit's own slot around the goal. */
  sx: number;
  sz: number;
  /** Group speed cap (m/s, before terrain multipliers); 0 = none. */
  speedCap: number;
  /** Tick the order was given. */
  startTick: number;
  /** Tick the unit started waiting for its field, -1 = not waiting. */
  waitSince: number;
  /** Times the slot was moved because a stopped unit stood on it (M5). */
  relocs: number;
  /** Cached aim point along the field and the tick it was computed (refreshed every 2nd tick). */
  ax: number;
  az: number;
  aimTick: number;
}

/** Stuck-progress state (M8). */
export interface Progress {
  x: number;
  z: number;
  tick: number;
  /** Consecutive windows without progress. */
  fails: number;
  /** Sidestep: direction (-1 left, +1 right) and end tick. */
  side: number;
  sideUntil: number;
  /** Temporary-obstacle avoidance end tick. */
  avoidUntil: number;
  /** Until this tick the unit passes through friendly units (stuck in a crowd). */
  ghostUntil: number;
  /**
   * Queue recognition (U4): tick of the real movement at the head of the queue this unit
   * waits in (its own progress, or inherited from the unit ahead). Stale = not queued.
   */
  flowSrc: number;
  /** Detour point round a group of units that do not give way, and the tick it is kept until. */
  dodgeX: number;
  dodgeZ: number;
  dodgeUntil: number;
}

/** Why a move order ended `blocked`: no route, wall/gate in the way, crowd, other. */
export type BlockCause = 'unreachable' | 'wall' | 'gate' | 'crowd' | 'other';

export interface MoveState {
  mode: MoveMode;
  goal: GoalOrder | null;
  /** How the last goal move ended; read and cleared by the order queue (O4). */
  ended: 'done' | 'blocked' | null;
  /** Why the last goal move ended `blocked` (diagnosis, U3 prelude). */
  blockCause: BlockCause;
  /** Tick the last order ended `blocked` (debug overlay), -1e9 = never. */
  lastBlockedTick: number;
  /** The ordered point was not reachable and was moved to the nearest reachable one (M6). */
  approx: boolean;
  prog: Progress;
  /** U4: waiting in a moving queue (not stuck; shown like `waitingPath`). */
  queued: boolean;
  route: RouteId | null;
  waypoint: number;
  /** Signed perpendicular offset from the route polyline (m). */
  lateral: number;
  /** A* path as nav node indices (start excluded). */
  path: number[] | null;
  pathIdx: number;
  /** Attack-move: engage enemies on the way. */
  engage: boolean;
  /** Enemy structure blocking the next step of the path, 0 = none. */
  obstructionId: EntityId | 0;
  link: LinkTravel | null;
}

/** Order kinds a unit can hold in its queue (UNIT_CONTROL v1.2 §3). */
export type UnitOrderKind = 'move' | 'fight' | 'attack' | 'patrol' | 'guard';

/** A move target prepared at issue time: the shared field cell and the unit's own slot (M5). */
export interface GoalPlan {
  cell: number;
  sx: number;
  sz: number;
  speedCap: number;
  approx: boolean;
}

/** One entry of a unit's order queue (O1). The first entry is the running order. */
export interface UnitOrder {
  id: number;
  kind: UnitOrderKind;
  /** Move / Fight / Patrol leg target, ground-layer or `layer`. */
  x: number;
  z: number;
  layer: Layer;
  /** Attack: the enemy. Guard: the friend. */
  targetId: EntityId | 0;
  fullSpeed: boolean;
  /** Prepared slot for a queued move (null = plan when the order starts). */
  plan: GoalPlan | null;
  /** The order has been started (movement primitives set up). */
  started: boolean;
  /** Patrol corners (other than the unit's start corner) and the corner heading to. */
  points: { x: number; z: number }[];
  pointIdx: number;
  /** Patrol: the unit's offset from the group centre, kept on every leg. */
  offX: number;
  offZ: number;
  /** Guard: tick of the next spot refresh. */
  nextTick: number;
  /** Tick the order was given (a queued approx plan is re-resolved when it starts later). */
  issuedTick: number;
}

export type FireStanceState = 'holdFire' | 'returnFire' | 'fireAtWill';
export type MoveStanceState = 'holdPosition' | 'maneuver' | 'roam';

export interface Stance {
  fire: FireStanceState;
  move: MoveStanceState;
}

export interface Knockback {
  vx: number;
  vz: number;
  untilTick: number;
}

/** What a wave unit is doing (TECH_PLAN §5.6, §5.7). */
export type WaveStage =
  | 'route'
  | 'paused'
  | 'tunnel'
  /** Free unit ordered to the tunnel entrance (human order task). */
  | 'dig'
  | 'target'
  | 'core'
  | 'return';

export interface WaveUnitState {
  stage: WaveStage;
}

/** A unit inside the tunnel (TECH_PLAN §5.6): not targetable, not on the nav grid. */
export interface UndergroundState {
  /** Distance travelled along the tunnel path (m). */
  dist: number;
}

export interface UnitEntity extends EntityBase {
  kind: 'Unit';
  type: UnitType;
  radius: number;
  speed: number;
  armor: number;
  knockbackImmune: boolean;
  /** Population cost (TECH_PLAN §5.7). */
  pop: number;
  vel: Vec2;
  statuses: StatusSet;
  attack: AttackProfile | null;
  combat: CombatState;
  move: MoveState;
  knock: Knockback | null;
  /** Wave this unit belongs to, 0 = none (idle / staged / guard). */
  waveId: number;
  wv: WaveUnitState;
  underground: UndergroundState | null;
  /** Order queue, max `ORDERS.maxQueue` (O1). */
  orders: UnitOrder[];
  stance: Stance;
  /** Wall segment this unit is bound to (wall archer), 0 = none. It dies with the wall. */
  anchorId: EntityId | 0;
  /** Defender worker state (DECISIONS 2026-12-12); null for every other unit. */
  worker: WorkerState | null;
}

/** A worker's job: the structure it repairs and whether it is standing in reach of it. */
export interface WorkerState {
  /** Structure being repaired (or walked to), 0 = no job. */
  targetId: number;
  /** In reach of the target and repairing it. */
  working: boolean;
  /** Tick from which the path to the target may be planned again. */
  nextRepathTick: number;
}

/** Commander order given to an AI hero (TECH_PLAN §7.3 FollowOrder). */
export type HeroOrder =
  | { kind: 'move'; x: number; z: number; layer: Layer; engage: boolean }
  | { kind: 'attackTarget'; targetId: EntityId }
  | { kind: 'hold' };

export type HeroAiMode = 'hold' | 'order' | 'retreat';

/** Hero AI state (TECH_PLAN §7.3). */
export interface HeroAiState {
  mode: HeroAiMode;
  /** HoldPosition anchor, with the layer it is on (wall-walk anchors stay on the wall-walk). */
  anchor: { x: number; z: number; layer: Layer };
  order: HeroOrder | null;
  targetId: EntityId | 0;
  /** Current A* path (nav nodes) and its goal node. */
  path: number[] | null;
  pathIdx: number;
  pathGoal: number;
  nextRepathTick: number;
  /** Archer AI: tick the current bow charge started, -1 = none. */
  bowSince: number;
}

/** Hero combat state (TECH_PLAN §7.2). Times are world ticks. */
export interface HeroCombat {
  /** Next tick LMB may attack. */
  nextAttackTick: number;
  /** Ready ticks of Q, E, R. */
  readyQ: number;
  readyE: number;
  readyR: number;
  /** Archer: tick the bow charge started, -1 = not charging. */
  chargeSince: number;
  /** Buttons held during the last processed input. */
  buttons: number;
  /** Volley in progress. */
  volley: { left: number; nextTick: number } | null;
  /** Knight Charge in progress. */
  dash: { untilTick: number; dirX: number; dirZ: number; hit: EntityId[] } | null;
  /** Plant Charge channel. */
  channel: { untilTick: number } | null;
  iframeUntil: number;
  lastDamageTick: number;
  knock: Knockback | null;
  /** Thief Lay Trap: spikes laid this round. */
  trapIds: EntityId[];
}

/** A hero (TECH_PLAN §7). Movement state is the shared controller body. */
export interface HeroEntity extends EntityBase {
  kind: 'Hero';
  heroClass: HeroClass;
  owner: PlayerIdx;
  radius: number;
  armor: number;
  statuses: StatusSet;
  /** Horizontal velocity (m/s), mirrors the body (projectile leading). */
  vel: Vec2;
  body: HeroBody;
  /** Player-controlled (hero mode) vs AI (TECH_PLAN §7.1). */
  controlled: boolean;
  hc: HeroCombat;
  ai: HeroAiState;
}

/** Tower attack state (TECH_PLAN §5.5). */
export interface TurretState {
  targetId: EntityId | 0;
  nextAttackTick: number;
}

/** Trap state (TECH_PLAN §5.5). */
export interface TrapState {
  /** Remaining charges; Infinity for unlimited. */
  charges: number;
  /** Tick from which it can trigger again. */
  readyTick: number;
  /** Units inside the footprint at the last check (entry detection). */
  inside: EntityId[];
  /** Disabled until this tick (Thief Disarm Traps: rest of the round). */
  disabledUntil: number;
}

export interface RepairState {
  /** Repair is paused until this tick (enemy hit). */
  pausedUntil: number;
  /** Fractional gold owed. */
  debt: number;
  /** Worker repairing it (DECISIONS 2026-12-12), 0 = started directly. A dead worker's repair stops. */
  worker: number;
}

export interface RebuildState {
  /** Earliest completion tick. */
  readyTick: number;
}

/** Masons' hut: the next worker is trained at `readyTick` (DECISIONS 2026-12-12). */
export interface TrainState {
  readyTick: number;
}

export interface StructureEntity extends EntityBase {
  kind: 'Structure';
  type: StructureType;
  /** Footprint cell indices (layer-local). */
  cells: number[];
  rect: Rect;
  height: number;
  destructible: boolean;
  blocks: boolean;
  gate: boolean;
  /** Gate opened (passable for everyone), e.g. by sabotage. */
  open: boolean;
  /** Destroyed map structure: passable rubble, kept for rebuild. */
  rubble: boolean;
  aggroTarget: boolean;
  /** Key of the map structure definition, null for built structures. */
  mapKey: string | null;
  /** Its top is wall-walk (outer wall segments). */
  wallWalk: boolean;
  armor: number;
  statuses: StatusSet;
  /** Visual damage stage 0..2 (TECH_PLAN §11.3). */
  stage: number;
  /** Gold invested (cost + upgrades), refunded on sell in PREP. */
  invested: number;
  upgrades: UpgradeId[];
  /** Hidden from ATT until revealed (TECH_PLAN §5.10). */
  hiddenFromAtt: boolean;
  /** Revealed to ATT for the rest of the round (traps after triggering, §5.5). */
  revealedToAtt: boolean;
  turret: TurretState | null;
  trap: TrapState | null;
  repair: RepairState | null;
  rebuild: RebuildState | null;
  /** Masons' hut: training of the next worker, null = none pending. */
  train: TrainState | null;
  /** Gate: the barricade built in its gap; 0 otherwise. */
  attachedTo: EntityId | 0;
  /** Production building: order given to units it spawns (§7 rally point), null = none. */
  rally: { kind: 'move' | 'fight'; x: number; z: number } | null;
  /** Reinforcement gate: tick from which `callReinforcements` is ready. */
  readyTick: number;
  /** Gate opened by sabotage until this tick, -1 = not timed. */
  openUntil: number;
  /** v1.1 building under construction (BATTLE placement); null = finished. */
  construction: ConstructionState | null;
  /** Last tick an enemy (or neutral) hit damaged it; -1e9 = never. */
  lastHitTick: number;
}

/** Construction site (v1.1 §3.4): HP grows linearly from 25 % to 100 % until `endTick`. */
export interface ConstructionState {
  endTick: number;
  /** Build time in ticks (progress = 1 − ticks left / totalTicks). */
  totalTicks: number;
  hpPerTick: number;
}

export interface ProjectileEntity extends EntityBase {
  kind: 'Projectile';
  type: ProjectileType;
  ownerId: EntityId;
  targetId: EntityId | 0;
  /** Velocity (m/s). */
  vel: Vec3;
  /** Hit carried: damage after attacker multipliers; target multipliers apply on hit. */
  src: HitSource;
  aoeRadius: number;
  /** Ballistic projectiles fly to `aim` without colliding and impact there. */
  ballistic: boolean;
  aim: Vec3;
  /** Tick on which it expires (ground impact). */
  endTick: number;
  /** Downward acceleration (m/s²), hero arrows. */
  gravity?: number;
  /** Impacts on the terrain (hero projectiles). */
  groundHit?: boolean;
  /** Emits `hero_hit` on a direct or AoE hit (hero projectiles). */
  heroId?: EntityId;
  /** AoE explosion knockback (m) on the units and heroes it hits. */
  knockback?: number;
}

export type AreaEffectType = AreaEffectKind;

/** Damage area on the ground (TECH_PLAN §5.1): fire rain, burning oil. */
export interface AreaEffectEntity extends EntityBase {
  kind: 'AreaEffect';
  type: AreaEffectType;
  ownerId: EntityId | 0;
  radius: number;
  /** Damage starts on this tick (after the telegraph). */
  startTick: number;
  /** Last tick (exclusive). */
  endTick: number;
  unitDps: number;
  structureDps: number;
  /** Only units on this layer are hit; null = every layer. */
  onlyLayer: Layer | null;
  /** One-shot blast at `startTick` (meteor, planted charge), then the area ends. */
  burst?: { unitDamage: number; structureDamage: number; coreOnly: boolean; knockback?: number };
}

export type Entity =
  UnitEntity | HeroEntity | StructureEntity | ProjectileEntity | AreaEffectEntity;

export const isUnit = (e: Entity | undefined): e is UnitEntity => e?.kind === 'Unit';
export const isHero = (e: Entity | undefined): e is HeroEntity => e?.kind === 'Hero';
export const isStructure = (e: Entity | undefined): e is StructureEntity => e?.kind === 'Structure';

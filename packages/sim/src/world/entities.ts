import type {
  EntityId,
  Layer,
  ProjectileType,
  Rect,
  RouteId,
  Side,
  StructureType,
  UnitType,
  Vec2,
  Vec3,
} from '@siege/shared';
import type { StatusSet } from '../combat/status';

export type EntityKind = 'Unit' | 'Structure' | 'Projectile';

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
}

export interface CombatState {
  targetId: EntityId | 0;
  /** Commander attack-target order: keep this target. */
  forced: boolean;
  nextAttackTick: number;
  /** Pending melee hit: tick it lands, -1 = none. */
  windupEndTick: number;
  windupTargetId: EntityId | 0;
}

export type MoveMode = 'idle' | 'route' | 'flow' | 'path' | 'hold';

export interface LinkTravel {
  linkId: number;
  startTick: number;
  endTick: number;
  from: Vec3;
  to: Vec3;
  toLayer: Layer;
}

export interface MoveState {
  mode: MoveMode;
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

export interface Knockback {
  vx: number;
  vz: number;
  untilTick: number;
}

export interface UnitEntity extends EntityBase {
  kind: 'Unit';
  type: UnitType;
  radius: number;
  speed: number;
  armor: number;
  knockbackImmune: boolean;
  vel: Vec2;
  statuses: StatusSet;
  attack: AttackProfile | null;
  combat: CombatState;
  move: MoveState;
  knock: Knockback | null;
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
}

export interface ProjectileEntity extends EntityBase {
  kind: 'Projectile';
  type: ProjectileType;
  ownerId: EntityId;
  targetId: EntityId | 0;
  /** Velocity (m/s). */
  vel: Vec3;
  /** Damage after attacker multipliers; target multipliers apply on hit. */
  damage: number;
  aoeRadius: number;
  vsStructures: number;
  vsUnits: number;
  /** Ballistic projectiles fly to `aim` without colliding and impact there. */
  ballistic: boolean;
  aim: Vec3;
  /** Tick on which it expires (ground impact). */
  endTick: number;
}

export type Entity = UnitEntity | StructureEntity | ProjectileEntity;

export const isUnit = (e: Entity | undefined): e is UnitEntity => e?.kind === 'Unit';
export const isStructure = (e: Entity | undefined): e is StructureEntity => e?.kind === 'Structure';

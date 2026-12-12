import {
  COMBAT,
  NAV,
  UNIT_STATS,
  sampleHeight,
  type Layer,
  type Side,
  type UnitType,
} from '@siege/shared';
import type { AttackProfile, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';

export function attackProfileOf(type: UnitType): AttackProfile | null {
  const s = UNIT_STATS[type];
  if (s.attack === 'none') return null;
  return {
    kind: s.attack,
    damage: s.damage,
    intervalTicks: Math.max(1, secondsToTicks(s.interval)),
    range: s.range,
    minRange: s.minRange,
    aggroRange:
      s.attack === 'melee'
        ? s.range + COMBAT.meleeAggroBonus
        : s.range * (s.prefersStructures ? 1 : COMBAT.rangedAcquireFactor),
    projectile: s.projectile,
    aoeRadius: s.aoeRadius,
    vsStructures: s.vsStructures,
    vsUnits: s.vsUnits,
    wallWalkRangeBonus: s.wallWalkRangeBonus,
    structuresOnly: s.structuresOnly,
    prefersStructures: s.prefersStructures,
    ignoresCore: s.ignoresCore,
    priority: s.priority,
  };
}

/** Spawns an idle unit at (x, z) on a layer. */
export function spawnUnit(
  world: World,
  type: UnitType,
  side: Side,
  x: number,
  z: number,
  layer: Layer = 0,
): UnitEntity {
  const s = UNIT_STATS[type];
  const u: UnitEntity = {
    id: world.ids.next(),
    kind: 'Unit',
    type,
    side,
    pos: { x, y: layer === 1 ? world.nav.wallWalkHeight : sampleHeight(world.map, x, z), z },
    rot: 0,
    hp: s.hp,
    maxHp: s.hp,
    layer,
    flags: 0,
    alive: true,
    radius: NAV.radius[s.size],
    speed: s.speed,
    armor: s.armor,
    knockbackImmune: s.knockbackImmune,
    pop: s.pop,
    vel: { x: 0, z: 0 },
    statuses: {},
    attack: attackProfileOf(type),
    combat: {
      targetId: 0,
      forced: false,
      nextAttackTick: 0,
      windupEndTick: -1,
      windupTargetId: 0,
      lastAttackTick: -1e9,
      lastHitTick: -1e9,
      lastHitBy: 0,
      acquiredTick: -1e9,
      anchorX: 0,
      anchorZ: 0,
      anchorSet: false,
      returning: false,
      ignoreId: 0,
      ignoreUntil: -1,
      stallTick: 0,
      stallReach: 0,
      slotTargetId: 0,
      slotRing: -1,
      slotIdx: 0,
      slotTryTick: -1e9,
      slotCheckTick: 0,
      slotCheckDist: 0,
      slotBad: -1,
      recoverUntil: -1,
    },
    move: {
      mode: 'idle',
      goal: null,
      ended: null,
      blockCause: 'other',
      lastBlockedTick: -1e9,
      approx: false,
      queued: false,
      prog: {
        x: 0,
        z: 0,
        tick: 0,
        fails: 0,
        side: 1,
        sideUntil: 0,
        avoidUntil: 0,
        ghostUntil: 0,
        flowSrc: -1e9,
        dodgeX: 0,
        dodgeZ: 0,
        dodgeUntil: 0,
      },
      route: null,
      waypoint: 0,
      lateral: 0,
      path: null,
      pathIdx: 0,
      engage: false,
      obstructionId: 0,
      link: null,
    },
    knock: null,
    waveId: 0,
    wv: { stage: 'route' },
    underground: null,
    orders: [],
    stance: { fire: 'fireAtWill', move: 'maneuver' },
    anchorId: 0,
    worker: type === 'worker' ? { targetId: 0, working: false, nextRepathTick: 0 } : null,
  };
  world.entities.set(u.id, u);
  return u;
}

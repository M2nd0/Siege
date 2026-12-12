import {
  HERO_ABILITIES,
  ORDERS,
  OrderCode,
  UnitState,
  ViewFlag,
  type Side,
  type ViewEntity,
} from '@siege/shared';
import { TICK_DT } from '../time';
import { hasStatus } from '../combat/status';
import type { Entity, HeroEntity, StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { structureInVision } from './reveal';

/** `own`: the viewer's own unit, which also shows its order state (K8); enemies show the basics. */
function unitState(world: World, u: UnitEntity, own: boolean): number {
  if (u.move.link) return UnitState.CLIMBING;
  if (u.combat.windupEndTick >= world.tick || u.combat.lastAttackTick >= world.tick - 10) {
    return UnitState.ATTACKING;
  }
  if (u.move.mode === 'hold') return UnitState.HOLD;
  if (own) {
    const g = u.move.goal;
    if (u.move.mode === 'goal' && g && g.waitSince >= 0) return UnitState.WAITING_PATH;
    if (u.move.mode === 'idle' && world.tick - u.move.lastBlockedTick <= ORDERS.blockedShowTicks) {
      return UnitState.BLOCKED;
    }
    if (u.combat.targetId && u.move.mode === 'goal' && u.move.engage) return UnitState.FIGHTING;
  }
  if (u.move.mode === 'idle' || u.move.mode === 'arrived') return UnitState.IDLE;
  return UnitState.MOVING;
}

const ORDER_CODE: Record<string, number> = {
  move: OrderCode.MOVE,
  fight: OrderCode.FIGHT,
  attack: OrderCode.ATTACK,
  patrol: OrderCode.PATROL,
  guard: OrderCode.GUARD,
};

/**
 * Views are built between ticks and show the state of the last completed tick: per-tick
 * statuses (sniper stealth) are checked at `tick − 1`.
 */
export const viewTick = (world: World): number => world.tick - 1;

function flagsOf(world: World, e: Entity): number {
  let f = 0;
  const now = viewTick(world);
  if (e.kind === 'Structure') {
    if (e.rubble) f |= ViewFlag.RUBBLE;
    if (e.open) f |= ViewFlag.OPEN;
    if (e.repair || e.rebuild) f |= ViewFlag.REPAIRING;
    if (hasStatus(e.statuses, 'stun', now)) f |= ViewFlag.STUNNED;
  } else if (e.kind === 'Unit' || e.kind === 'Hero') {
    if (hasStatus(e.statuses, 'stun', now)) f |= ViewFlag.STUNNED;
    if (hasStatus(e.statuses, 'invisible', now)) f |= ViewFlag.INVISIBLE;
    if (e.kind === 'Unit' && e.underground) f |= ViewFlag.UNDERGROUND;
    if (e.kind === 'Hero' && !e.controlled) f |= ViewFlag.HERO_AI;
  }
  return f;
}

/** Converts an entity to its view record. */
export function toViewEntity(world: World, e: Entity, own = false): ViewEntity {
  let type: ViewEntity['type'];
  let state = 0;
  if (e.kind === 'Hero') type = e.heroClass;
  else type = e.type;
  if (e.kind === 'Unit') state = unitState(world, e, own);
  else if (e.kind === 'Structure') state = e.stage;
  else if (e.kind === 'Hero') state = heroState(world, e);
  const v: ViewEntity = {
    id: e.id,
    kind: e.kind,
    type,
    side: e.side,
    x: e.pos.x,
    y: e.pos.y,
    z: e.pos.z,
    yaw: e.rot,
    hp: e.hp,
    maxHp: e.maxHp,
    layer: e.layer,
    state,
    flags: flagsOf(world, e),
  };
  if (own && e.kind === 'Unit' && e.orders.length > 0) {
    v.ord = {
      kind: ORDER_CODE[e.orders[0]!.kind]!,
      id: e.orders[0]!.id,
      queued: e.orders.length - 1,
      target: e.combat.targetId || e.orders[0]!.targetId || 0,
    };
  }
  if (e.kind === 'Structure' && e.construction) {
    const c = e.construction;
    v.build = Math.min(1, Math.max(0, 1 - (c.endTick - world.tick) / c.totalTicks));
  }
  if (e.kind === 'Hero') {
    const now = world.tick;
    v.hero = {
      vy: e.body.vy,
      pitch: e.body.pitch,
      abilityCooldowns: [e.hc.readyQ, e.hc.readyE, e.hc.readyR].map(
        (t) => Math.max(0, t - now) * TICK_DT,
      ),
    };
  }
  return v;
}

function heroState(world: World, h: HeroEntity): number {
  if (h.body.climb) return UnitState.CLIMBING;
  const c = h.hc;
  if (c.dash || c.volley || c.channel || c.chargeSince >= 0 || c.nextAttackTick > world.tick) {
    return UnitState.ATTACKING;
  }
  return Math.hypot(h.vel.x, h.vel.z) > 0.1 ? UnitState.MOVING : UnitState.IDLE;
}

/** An invisible hero is visible to an enemy hero of `side` within 3 m (Smoke Bomb, §7.2). */
function seenByEnemyHero(world: World, side: Side, h: HeroEntity): boolean {
  const r = HERO_ABILITIES.thief.smokeBomb.revealRadius;
  for (const o of world.heroList) {
    if (o.side === side && o.alive && Math.hypot(o.pos.x - h.pos.x, o.pos.z - h.pos.z) <= r) {
      return true;
    }
  }
  return false;
}

function enemyStructureForAtt(world: World, s: StructureEntity, out: ViewEntity[]): void {
  if (!s.hiddenFromAtt) {
    out.push(toViewEntity(world, s));
    return;
  }
  const rv = world.reveal;
  if (!rv.revealed.has(s.id)) return;
  if (structureInVision(world, s)) {
    const v = toViewEntity(world, s);
    rv.lastKnown.set(s.id, { ...v });
    out.push(v);
  } else {
    const last = rv.lastKnown.get(s.id) ?? toViewEntity(world, s);
    rv.lastKnown.set(s.id, last);
    out.push({ ...last, flags: last.flags | ViewFlag.LAST_KNOWN });
  }
}

/**
 * Entities visible to a side (TECH_PLAN §5.10): own entities always; map structures, built
 * walls/gates and wall towers always; hidden DEF structures for ATT once revealed (last-known
 * state out of vision); enemy units, heroes, projectiles and areas only in current vision;
 * invisible enemies never; underground units for DEF only once the tunnel is detected.
 */
export function visibleEntitiesFor(world: World, side: Side): ViewEntity[] {
  const out: ViewEntity[] = [];
  const vis = world.vis;
  const now = viewTick(world);
  const seen = new Set<number>();
  for (const e of world.entities.values()) {
    if (!e.alive) continue;
    if (e.side === side) {
      out.push(toViewEntity(world, e, true));
      continue;
    }
    if (e.kind === 'Structure') {
      if (side === 'ATT') {
        seen.add(e.id);
        enemyStructureForAtt(world, e, out);
      } else if (structureInVision(world, e, 'DEF')) {
        out.push(toViewEntity(world, e));
      }
      continue;
    }
    if (e.kind === 'Unit' && e.underground) {
      if (world.tunnel.detected) out.push(toViewEntity(world, e));
      continue;
    }
    if ((e.kind === 'Unit' || e.kind === 'Hero') && hasStatus(e.statuses, 'invisible', now)) {
      if (e.kind === 'Hero' && seenByEnemyHero(world, side, e)) out.push(toViewEntity(world, e));
      continue;
    }
    if (vis.isVisible(side, e.pos.x, e.pos.z)) out.push(toViewEntity(world, e));
  }
  if (side === 'ATT') {
    // Revealed structures that are gone: ATT keeps the last-known state until it sees the spot.
    for (const [id, last] of world.reveal.lastKnown) {
      if (seen.has(id)) continue;
      if (vis.isVisible('ATT', last.x, last.z)) world.reveal.lastKnown.delete(id);
      else out.push({ ...last, flags: last.flags | ViewFlag.LAST_KNOWN });
    }
  }
  return out;
}

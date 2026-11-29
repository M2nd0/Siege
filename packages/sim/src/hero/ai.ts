import {
  HERO,
  HERO_ABILITIES,
  HERO_AI,
  HeroButton,
  type HeroInput,
  type Vec3,
} from '@siege/shared';
import { COMBAT } from '@siege/shared';
import { hasStatus } from '../combat/status';
import { findPath } from '../nav/astar';
import { distToRect, isStructureTargetable } from '../structures/structures';
import type { Entity, HeroEntity } from '../world/entities';
import type { World } from '../world/world';
import {
  castHeroAbility,
  enemiesInArc,
  enemiesNear,
  heroSeesThrough,
  type Combatant,
  type Slot,
} from './abilities';
import type { HeroEnv } from './controller';

/**
 * Hero AI (TECH_PLAN §7.3) for heroes that are not player-controlled: HoldPosition (stay within
 * 6 m of the anchor, fight enemies within 15 m), FollowOrder (the last commander order given to
 * the hero), Retreat (HP < 25 % → own spawn until HP > 60 %). Uses Q/E when off cooldown and
 * ≥ 2 enemies (or one enemy hero) are in the ability area; never R. Aims at the target's current
 * position. It produces the same 60 Hz input frames a player would, run by the shared controller.
 */

type AiTarget = Combatant | Extract<Entity, { kind: 'Structure' }>;

const spawnOf = (h: HeroEntity): { x: number; z: number } => HERO.spawn[h.side];

/** The AI's side can see this enemy (fog, stealth; Smoke Bomb within 3 m of the hero). */
function canSee(world: World, h: HeroEntity, e: Entity): boolean {
  if (!e.alive) return false;
  if (e.kind === 'Hero') {
    if (hasStatus(e.statuses, 'invisible', world.tick) && !heroSeesThrough(h, e)) return false;
  } else if (e.kind === 'Unit') {
    if (e.underground || hasStatus(e.statuses, 'invisible', world.tick)) return false;
  }
  return world.vis.isVisible(h.side, e.pos.x, e.pos.z);
}

function surfaceDist(h: HeroEntity, t: AiTarget): number {
  if (t.kind === 'Structure') return distToRect(h.pos.x, h.pos.z, t.rect) - h.radius;
  return Math.hypot(t.pos.x - h.pos.x, t.pos.z - h.pos.z) - h.radius - t.radius;
}

/** Distance at which the class attacks with LMB. */
function attackRange(h: HeroEntity): number {
  switch (h.heroClass) {
    case 'knight':
      return HERO_ABILITIES.knight.sword.range;
    case 'thief':
      return HERO_ABILITIES.thief.dagger.range;
    case 'archer':
      return HERO_AI.rangedRange.archer;
    case 'mage':
      return HERO_AI.rangedRange.mage;
  }
}

function pickTarget(world: World, h: HeroEntity): Combatant | null {
  const ai = h.ai;
  let best: Combatant | null = null;
  let bestD = Infinity;
  const leash = HERO_AI.anchorRadius + HERO_AI.fightRadius;
  const anchored = ai.mode === 'hold';
  for (const e of enemiesNear(world, h, h.pos.x, h.pos.z, HERO_AI.fightRadius)) {
    if (!canSee(world, h, e)) continue;
    if (e.kind === 'Unit' && e.move.link) continue;
    if (anchored && Math.hypot(e.pos.x - ai.anchor.x, e.pos.z - ai.anchor.z) > leash) continue;
    const d = Math.hypot(e.pos.x - h.pos.x, e.pos.z - h.pos.z);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

/** Steering toward `goal` along an A* path on both layers (stairs, ladders for ATT). */
function steer(
  world: World,
  h: HeroEntity,
  gx: number,
  gz: number,
  layer: 0 | 1,
): { x: number; z: number } {
  const nav = world.nav;
  const ai = h.ai;
  const goal = nav.nodeAt(layer, gx, gz);
  if (goal !== ai.pathGoal || !ai.path || world.tick >= ai.nextRepathTick) {
    const start = nav.nodeAt(h.layer, h.pos.x, h.pos.z);
    // An unreachable goal keeps an empty path until the next repath (no A* every tick).
    ai.path = findPath(nav, start, goal, h.side, undefined, true) ?? [];
    ai.pathIdx = 0;
    ai.pathGoal = goal;
    ai.nextRepathTick = world.tick + HERO_AI.repathTicks;
  }
  const path = ai.path;
  if (path) {
    while (ai.pathIdx < path.length) {
      const n = path[ai.pathIdx]!;
      const reached =
        nav.layerOf(n) === h.layer &&
        Math.hypot(nav.centerX(n) - h.pos.x, nav.centerZ(n) - h.pos.z) <= HERO_AI.nodeReach;
      if (!reached) break;
      ai.pathIdx++;
    }
    if (ai.pathIdx < path.length) {
      const n = path[ai.pathIdx]!;
      return { x: nav.centerX(n) - h.pos.x, z: nav.centerZ(n) - h.pos.z };
    }
  }
  return { x: gx - h.pos.x, z: gz - h.pos.z };
}

/** Builds `count` input frames that move along `dir` while looking at `look` (or along dir). */
function frames(
  h: HeroEntity,
  dir: { x: number; z: number } | null,
  look: Vec3 | null,
  buttons: number,
  count: number,
): HeroInput[] {
  let yaw = h.body.yaw;
  let pitch = 0;
  if (look) {
    const eyeY = h.pos.y + HERO.eyeHeight;
    const dx = look.x - h.pos.x;
    const dz = look.z - h.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-3) yaw = Math.atan2(dx, dz);
    pitch = Math.atan2(look.y - eyeY, Math.max(d, 1e-3));
    if (h.heroClass === 'archer') {
      // Gravity drop of the arrow over the distance (no target leading).
      const b = HERO_ABILITIES.archer.bow;
      const t = d / b.speed;
      pitch += Math.atan2(0.5 * b.gravity * t * t, Math.max(d, 1e-3));
    }
  } else if (dir && Math.hypot(dir.x, dir.z) > 1e-3) {
    yaw = Math.atan2(dir.x, dir.z);
  }
  let mx = 0;
  let mz = 0;
  if (dir) {
    const l = Math.hypot(dir.x, dir.z);
    if (l > 1e-3) {
      const ux = dir.x / l;
      const uz = dir.z / l;
      // Local frame: forward (sin yaw, cos yaw), right (−cos yaw, sin yaw).
      mz = ux * Math.sin(yaw) + uz * Math.cos(yaw);
      mx = -ux * Math.cos(yaw) + uz * Math.sin(yaw);
    }
  }
  const out: HeroInput[] = [];
  for (let i = 0; i < count; i++) {
    out.push({ seq: 0, dt: HERO.inputDt, moveX: mx, moveZ: mz, yaw, pitch, buttons });
  }
  return out;
}

function aimOf(t: AiTarget): Vec3 {
  if (t.kind === 'Structure')
    return { x: t.pos.x, y: t.pos.y + Math.min(t.height / 2, 2), z: t.pos.z };
  return { x: t.pos.x, y: t.pos.y + COMBAT.bodyCenterHeight, z: t.pos.z };
}

/** Q/E use rule: ≥ 2 enemies (or one enemy hero) in the ability area (TECH_PLAN §7.3). */
function worthIt(group: readonly Combatant[]): boolean {
  return group.length >= HERO_AI.abilityMinEnemies || group.some((e) => e.kind === 'Hero');
}

function tryAbilities(world: World, h: HeroEntity, t: Combatant): void {
  const d = Math.hypot(t.pos.x - h.pos.x, t.pos.z - h.pos.z);
  const at = aimOf(t);
  const near = (r: number): Combatant[] => enemiesNear(world, h, t.pos.x, t.pos.z, r);
  const tryCast = (slot: Slot, ok: boolean): void => {
    if (ok) castHeroAbility(world, h, slot, at);
  };
  switch (h.heroClass) {
    case 'knight': {
      const k = HERO_ABILITIES.knight;
      tryCast('Q', worthIt(enemiesInArc(world, h, k.shieldBash.range, k.shieldBash.arcDeg)));
      tryCast('E', worthIt(enemiesNear(world, h, h.pos.x, h.pos.z, k.warCry.radius)));
      break;
    }
    case 'archer':
      tryCast('Q', d <= HERO_AI.rangedRange.archer && worthIt(near(4)));
      tryCast('E', d <= HERO_AI.rangedRange.archer && worthIt(near(4)));
      break;
    case 'mage': {
      const m = HERO_ABILITIES.mage;
      tryCast('Q', d <= m.fireball.range && worthIt(near(m.fireball.radius)));
      tryCast('E', d <= m.iceBlast.range && worthIt(near(m.iceBlast.radius)));
      break;
    }
    case 'thief': {
      const th = HERO_ABILITIES.thief;
      tryCast('Q', worthIt(enemiesNear(world, h, h.pos.x, h.pos.z, th.disarmTraps.radius)));
      // Sabotage validates its own target (tower / gate / siege machine within 5 m).
      tryCast('E', true);
      break;
    }
  }
}

/** One tick of AI thinking: returns the three 60 Hz frames for this tick. */
export function heroAiThink(world: World, _env: HeroEnv, h: HeroEntity): HeroInput[] {
  const ai = h.ai;
  const n = HERO.inputsPerTick;
  if (h.body.climb) {
    // On stairs / a ladder: keep going (W held) and re-plan from the far end.
    ai.path = null;
    return frames(h, null, null, 0, n).map((f) => ({ ...f, moveZ: 1 }));
  }
  const frac = h.hp / h.maxHp;
  if (ai.mode !== 'retreat' && frac < HERO_AI.retreatBelow) {
    ai.mode = 'retreat';
    ai.path = null;
    h.hc.chargeSince = -1;
  } else if (ai.mode === 'retreat' && frac > HERO_AI.retreatUntil) {
    ai.mode = ai.order ? 'order' : 'hold';
    ai.path = null;
  }
  if (ai.mode === 'retreat') {
    const sp = spawnOf(h);
    const far = Math.hypot(sp.x - h.pos.x, sp.z - h.pos.z) > 1;
    return frames(
      h,
      far ? steer(world, h, sp.x, sp.z, 0) : null,
      null,
      far ? HeroButton.SPRINT : 0,
      n,
    );
  }

  // FollowOrder: explicit target, or the move / attack-move point.
  const order = ai.order;
  let target: AiTarget | null = null;
  if (order?.kind === 'attackTarget') {
    const t = world.entities.get(order.targetId);
    const valid =
      !!t &&
      t.side !== h.side &&
      ((t.kind === 'Structure' && isStructureTargetable(t)) ||
        ((t.kind === 'Unit' || t.kind === 'Hero') && canSee(world, h, t)));
    if (valid) target = t as AiTarget;
    else {
      ai.order = null;
      ai.mode = 'hold';
      ai.anchor = { x: h.pos.x, z: h.pos.z, layer: h.layer };
    }
  }
  const engage = order?.kind !== 'move' || order.engage;
  if (!target && engage) target = pickTarget(world, h);

  if (target) {
    ai.targetId = target.id;
    const range = attackRange(h);
    const dist = surfaceDist(h, target);
    const ranged = h.heroClass === 'archer' || h.heroClass === 'mage';
    const want = ranged ? range * HERO_AI.rangedKeepFraction : range - 0.3;
    let dir: { x: number; z: number } | null = null;
    if (dist > want) {
      const p = target.kind === 'Structure' ? target.pos : target.pos;
      dir = steer(world, h, p.x, p.z, target.layer);
    }
    let buttons = 0;
    if (dist <= range) {
      if (h.heroClass === 'archer') {
        const charged =
          h.hc.chargeSince >= 0 && h.body.time - h.hc.chargeSince >= HERO_AI.bowCharge;
        if (!charged) buttons |= HeroButton.LMB;
      } else {
        buttons |= HeroButton.LMB;
      }
      if (target.kind !== 'Structure') tryAbilities(world, h, target);
    }
    return frames(h, dir, aimOf(target), buttons, n);
  }
  ai.targetId = 0;
  h.hc.chargeSince = -1;

  if (order?.kind === 'move') {
    const d = Math.hypot(order.x - h.pos.x, order.z - h.pos.z);
    if (d <= 1.5 && h.layer === order.layer) {
      ai.order = null;
      ai.mode = 'hold';
      ai.anchor = { x: order.x, z: order.z, layer: order.layer };
      return frames(h, null, null, 0, n);
    }
    return frames(h, steer(world, h, order.x, order.z, order.layer), null, 0, n);
  }
  // HoldPosition: walk back (on the anchor's layer) when more than 6 m away or off its layer.
  const da = Math.hypot(ai.anchor.x - h.pos.x, ai.anchor.z - h.pos.z);
  if (da > HERO_AI.anchorRadius || h.layer !== ai.anchor.layer) {
    return frames(h, steer(world, h, ai.anchor.x, ai.anchor.z, ai.anchor.layer), null, 0, n);
  }
  return frames(h, null, null, 0, n);
}

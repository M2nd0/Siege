import {
  COMBAT,
  HERO,
  HERO_ABILITIES,
  SIEGE_UNIT_TYPES,
  sampleHeight,
  type EntityId,
  type ProjectileType,
  type Vec3,
} from '@siege/shared';
import { spawnAreaEffect } from '../abilities/areaEffects';
import { attackerMultiplier, hit, type HitSource } from '../combat/damage';
import { knockback } from '../combat/knockback';
import { heroHitEvent } from '../combat/projectiles';
import { applyStatus, hasStatus } from '../combat/status';
import { isHeroTargetable } from '../combat/targeting';
import {
  createStructure,
  distToRect,
  isStructureTargetable,
  setGateOpen,
} from '../structures/structures';
import { secondsToTicks, TICK_DT } from '../time';
import type { HeroEntity, ProjectileEntity, StructureEntity, UnitEntity } from '../world/entities';
import type { HeroAbilityId } from '../world/events';
import type { World } from '../world/world';

/**
 * Hero attacks and abilities (TECH_PLAN §7.2). Every function validates its own preconditions
 * (cooldown, side rule, range, something to act on) and returns false without side effects when
 * it cannot fire; a successful cast starts its cooldown and emits `hero_ability`.
 */

export type Slot = 'Q' | 'E' | 'R';
export type Combatant = UnitEntity | HeroEntity;

const K = HERO_ABILITIES.knight;
const A = HERO_ABILITIES.archer;
const M = HERO_ABILITIES.mage;
const T = HERO_ABILITIES.thief;
const DEG = Math.PI / 180;

/** Player-controlled ×1.15, AI ×0.6 (TECH_PLAN §7.1). */
export function heroModeMult(h: HeroEntity): number {
  return h.controlled ? HERO.playerDamageMult : HERO.aiDamageMult;
}

/** Mode multiplier × outgoing statuses (War Cry buff, weaken). */
export function heroDamageMult(world: World, h: HeroEntity): number {
  return heroModeMult(h) * attackerMultiplier(world, h);
}

export function heroSource(
  world: World,
  h: HeroEntity,
  damage: number,
  ranged: boolean,
): HitSource {
  return {
    id: h.id,
    side: h.side,
    damage: damage * heroDamageMult(world, h),
    vsStructures: 1,
    vsUnits: 1,
    x: h.pos.x,
    z: h.pos.z,
    attackerType: null,
    ranged,
  };
}

/** Eye position and view direction (pitch > 0 looks up). */
export function heroEye(h: HeroEntity): { eye: Vec3; dir: Vec3 } {
  const cp = Math.cos(h.body.pitch);
  return {
    eye: { x: h.pos.x, y: h.pos.y + HERO.eyeHeight, z: h.pos.z },
    dir: {
      x: Math.sin(h.body.yaw) * cp,
      y: Math.sin(h.body.pitch),
      z: Math.cos(h.body.yaw) * cp,
    },
  };
}

/**
 * Ground point under the crosshair: the first terrain hit along the view ray, or the ray end
 * projected to the ground, at most `maxRange` (horizontal) from the hero.
 */
export function aimPoint(world: World, h: HeroEntity, maxRange: number): Vec3 {
  const { eye, dir } = heroEye(h);
  const horiz = Math.hypot(dir.x, dir.z);
  const maxLen = horiz > 1e-6 ? maxRange / horiz : maxRange;
  for (let d = HERO.aimRayStep; d <= maxLen; d += HERO.aimRayStep) {
    const x = eye.x + dir.x * d;
    const y = eye.y + dir.y * d;
    const z = eye.z + dir.z * d;
    const g = sampleHeight(world.map, x, z);
    if (y <= g) return { x, y: g, z };
  }
  const x = eye.x + dir.x * maxLen;
  const z = eye.z + dir.z * maxLen;
  return { x, y: sampleHeight(world.map, x, z), z };
}

/** Clamps a target point to `range` (horizontal) around the hero. */
export function clampToRange(h: HeroEntity, p: Vec3, range: number): Vec3 {
  const dx = p.x - h.pos.x;
  const dz = p.z - h.pos.z;
  const d = Math.hypot(dx, dz);
  if (d <= range) return p;
  return { x: h.pos.x + (dx / d) * range, y: p.y, z: h.pos.z + (dz / d) * range };
}

function abilityEvent(
  world: World,
  h: HeroEntity,
  ability: HeroAbilityId,
  tx: number,
  tz: number,
): void {
  world.events.push({
    t: 'hero_ability',
    heroId: h.id,
    ability,
    x: h.pos.x,
    y: h.pos.y,
    z: h.pos.z,
    tx,
    tz,
  });
}

/** Smoke Bomb breaks on attack (TECH_PLAN §7.2). */
function breakStealth(h: HeroEntity): void {
  delete h.statuses.invisible;
}

/** Enemy units and heroes within `r` of (x,z) that can be hit (`yRange`: vertical reach). */
export function enemiesNear(
  world: World,
  h: { side: HeroEntity['side'] },
  x: number,
  z: number,
  r: number,
): Combatant[] {
  const out: Combatant[] = [];
  world.grid.query(x, z, r + 3, (_i, u) => {
    if (!u.alive || u.side === h.side || u.move.link || u.underground) return;
    if (Math.hypot(u.pos.x - x, u.pos.z - z) <= r + u.radius) out.push(u);
  });
  for (const o of world.heroList) {
    if (o.side === h.side || !o.alive || o.body.climb) continue;
    if (Math.hypot(o.pos.x - x, o.pos.z - z) <= r + o.radius) out.push(o);
  }
  return out;
}

/** Allied units and heroes (incl. the caster) within `r`. */
function alliesNear(world: World, h: HeroEntity, r: number): Combatant[] {
  const out: Combatant[] = [];
  world.grid.query(h.pos.x, h.pos.z, r + 3, (_i, u) => {
    if (u.alive && u.side === h.side && Math.hypot(u.pos.x - h.pos.x, u.pos.z - h.pos.z) <= r)
      out.push(u);
  });
  for (const o of world.heroList) {
    if (o.side === h.side && Math.hypot(o.pos.x - h.pos.x, o.pos.z - h.pos.z) <= r) out.push(o);
  }
  return out;
}

const verticalOk = (h: HeroEntity, e: { pos: Vec3 }): boolean =>
  Math.abs(e.pos.y - h.pos.y) <= HERO.height + 0.5;

/** Enemies (units, heroes) in a frontal arc of the hero. */
export function enemiesInArc(
  world: World,
  h: HeroEntity,
  range: number,
  arcDeg: number,
): Combatant[] {
  const fx = Math.sin(h.rot);
  const fz = Math.cos(h.rot);
  const cosHalf = Math.cos((arcDeg / 2) * DEG);
  return enemiesNear(world, h, h.pos.x, h.pos.z, range + h.radius).filter((e) => {
    if (!verticalOk(h, e)) return false;
    if (e.kind === 'Hero' && !isHeroTargetable(world, e) && !heroSeesThrough(h, e)) return false;
    if (e.kind === 'Unit' && hasStatus(e.statuses, 'invisible', world.tick)) return false;
    const dx = e.pos.x - h.pos.x;
    const dz = e.pos.z - h.pos.z;
    const d = Math.hypot(dx, dz);
    if (d - e.radius > range + h.radius) return false;
    return d < 1e-6 || (dx * fx + dz * fz) / d >= cosHalf;
  });
}

/** An invisible hero is visible to enemy heroes within 3 m (Smoke Bomb). */
export function heroSeesThrough(viewer: { pos: Vec3 }, e: HeroEntity): boolean {
  return Math.hypot(viewer.pos.x - e.pos.x, viewer.pos.z - e.pos.z) <= T.smokeBomb.revealRadius;
}

/** Nearest enemy structure in front of the hero within `range` (melee fallback). */
function structureInFront(
  world: World,
  h: HeroEntity,
  range: number,
  arcDeg: number,
): StructureEntity | null {
  const fx = Math.sin(h.rot);
  const fz = Math.cos(h.rot);
  const cosHalf = Math.cos((arcDeg / 2) * DEG);
  let best: StructureEntity | null = null;
  let bestD = Infinity;
  for (const s of world.entities.values()) {
    if (s.kind !== 'Structure' || s.side === h.side || !isStructureTargetable(s)) continue;
    if (Math.abs(s.pos.y - h.pos.y) > HERO.height + 0.5 && h.pos.y > s.pos.y + s.height) continue;
    const d = distToRect(h.pos.x, h.pos.z, s.rect) - h.radius;
    if (d > range || d >= bestD) continue;
    const cx = Math.max(s.rect.x0, Math.min(s.rect.x1, h.pos.x)) - h.pos.x;
    const cz = Math.max(s.rect.z0, Math.min(s.rect.z1, h.pos.z)) - h.pos.z;
    const l = Math.hypot(cx, cz);
    if (l > 1e-6 && (cx * fx + cz * fz) / l < cosHalf) continue;
    best = s;
    bestD = d;
  }
  return best;
}

/** Knocks a unit or hero `meters` away along (dx, dz). */
export const knock = (world: World, e: Combatant, dx: number, dz: number, meters: number): void => {
  knockback(world, e, dx, dz, meters);
};

function stun(
  world: World,
  e: { statuses: HeroEntity['statuses'] },
  seconds: number,
  src: EntityId,
): void {
  applyStatus(e.statuses, 'stun', world.tick, secondsToTicks(seconds), 1, 0, src);
}

/** Spawns a free-aimed hero projectile along the view direction (TECH_PLAN §7.2). */
function shoot(
  world: World,
  h: HeroEntity,
  type: ProjectileType,
  speed: number,
  src: HitSource,
  opts: {
    gravity?: number;
    aoeRadius?: number;
    range?: number;
    dir?: Vec3;
    knockback?: number;
  } = {},
): ProjectileEntity {
  const { eye, dir: viewDir } = heroEye(h);
  const dir = opts.dir ?? viewDir;
  const flight = opts.range !== undefined ? opts.range / speed : HERO.projectileMaxFlight;
  const p: ProjectileEntity = {
    id: world.ids.next(),
    kind: 'Projectile',
    type,
    side: h.side,
    pos: {
      x: eye.x + dir.x * HERO.muzzleOffset,
      y: eye.y + dir.y * HERO.muzzleOffset,
      z: eye.z + dir.z * HERO.muzzleOffset,
    },
    rot: h.rot,
    hp: 1,
    maxHp: 1,
    layer: h.layer,
    flags: 0,
    alive: true,
    ownerId: h.id,
    targetId: 0,
    vel: { x: dir.x * speed, y: dir.y * speed, z: dir.z * speed },
    src: { ...src, ranged: true },
    aoeRadius: opts.aoeRadius ?? 0,
    ballistic: false,
    aim: { x: eye.x + dir.x * speed * flight, y: 0, z: eye.z + dir.z * speed * flight },
    endTick: world.tick + Math.max(1, Math.ceil(flight / TICK_DT)),
    gravity: opts.gravity ?? 0,
    groundHit: true,
    heroId: h.id,
  };
  if (opts.knockback) p.knockback = opts.knockback;
  world.entities.set(p.id, p);
  return p;
}

// ---------------------------------------------------------------- LMB

/** Knight sword arc: 100°, 2.5 m, 45 dmg (TECH_PLAN §7.2). */
export function swordAttack(world: World, h: HeroEntity): boolean {
  const s = K.sword;
  if (world.tick < h.hc.nextAttackTick) return false;
  h.hc.nextAttackTick = world.tick + secondsToTicks(s.interval);
  abilityEvent(
    world,
    h,
    'sword',
    h.pos.x + Math.sin(h.rot) * s.range,
    h.pos.z + Math.cos(h.rot) * s.range,
  );
  const src = heroSource(world, h, s.damage, false);
  const victims = enemiesInArc(world, h, s.range, s.arcDeg)
    .map((v) => ({ v, d: Math.hypot(v.pos.x - h.pos.x, v.pos.z - h.pos.z) }))
    .sort((a, b) => a.d - b.d || a.v.id - b.v.id)
    .slice(0, s.maxTargets)
    .map((e) => e.v);
  for (const v of victims) {
    const dealt = hit(world, v, src, 'melee');
    heroHitEvent(world, h.id, v, v.pos.x, v.pos.z, dealt);
  }
  if (victims.length === 0) {
    const st = structureInFront(world, h, s.range, s.arcDeg);
    if (st) heroHitEvent(world, h.id, st, h.pos.x, h.pos.z, hit(world, st, src, 'melee'));
  }
  return true;
}

/** Thief dagger: 2 m, 35 dmg, backstab from the target's rear 120° ×3 (TECH_PLAN §7.2). */
export function daggerAttack(world: World, h: HeroEntity): boolean {
  const d = T.dagger;
  if (world.tick < h.hc.nextAttackTick) return false;
  h.hc.nextAttackTick = world.tick + secondsToTicks(d.interval);
  breakStealth(h);
  abilityEvent(
    world,
    h,
    'dagger',
    h.pos.x + Math.sin(h.rot) * d.range,
    h.pos.z + Math.cos(h.rot) * d.range,
  );
  const victims = enemiesInArc(world, h, d.range, d.arcDeg);
  let target: Combatant | null = null;
  let best = Infinity;
  for (const v of victims) {
    const dist = Math.hypot(v.pos.x - h.pos.x, v.pos.z - h.pos.z);
    if (dist < best) {
      best = dist;
      target = v;
    }
  }
  if (!target) {
    const st = structureInFront(world, h, d.range, d.arcDeg);
    if (st) {
      const dealt = hit(world, st, heroSource(world, h, d.damage, false), 'melee');
      heroHitEvent(world, h.id, st, h.pos.x, h.pos.z, dealt);
    }
    return true;
  }
  const mult = isBackstab(h, target) ? d.backstab : 1;
  const dealt = hit(world, target, heroSource(world, h, d.damage * mult, false), 'melee');
  heroHitEvent(world, h.id, target, target.pos.x, target.pos.z, dealt);
  return true;
}

/** The attacker stands in the target's rear 120° (TECH_PLAN §7.2 backstab). */
export function isBackstab(h: { pos: Vec3 }, target: { pos: Vec3; rot: number }): boolean {
  const dx = h.pos.x - target.pos.x;
  const dz = h.pos.z - target.pos.z;
  const l = Math.hypot(dx, dz);
  if (l < 1e-6) return false;
  // Facing of the target vs the direction to the attacker: rear means opposite.
  const cos = (dx * Math.sin(target.rot) + dz * Math.cos(target.rot)) / l;
  return cos <= -Math.cos((T.dagger.backstabArcDeg / 2) * DEG);
}

/** Mage magic bolt: 35 dmg, 40 m/s, 0.7 s (TECH_PLAN §7.2). */
export function boltAttack(world: World, h: HeroEntity, dir?: Vec3): boolean {
  const b = M.bolt;
  if (world.tick < h.hc.nextAttackTick) return false;
  h.hc.nextAttackTick = world.tick + secondsToTicks(b.interval);
  const p = shoot(world, h, 'magic', b.speed, heroSource(world, h, b.damage, true), { dir });
  abilityEvent(world, h, 'bolt', p.aim.x, p.aim.z);
  return true;
}

/** Archer bow release: charge 0.2–1.0 s → 30–90 dmg, 60 m/s with gravity (TECH_PLAN §7.2). */
export function releaseBow(
  world: World,
  h: HeroEntity,
  chargeSeconds: number,
  dir?: Vec3,
): boolean {
  const b = A.bow;
  if (chargeSeconds < b.minCharge) return false;
  const f = (Math.min(b.maxCharge, chargeSeconds) - b.minCharge) / (b.maxCharge - b.minCharge);
  const dmg = b.minDamage + (b.maxDamage - b.minDamage) * f;
  const p = shoot(world, h, 'arrow', b.speed, heroSource(world, h, dmg, true), {
    gravity: b.gravity,
    dir,
  });
  h.hc.nextAttackTick = world.tick + secondsToTicks(b.recovery);
  abilityEvent(world, h, 'bow', p.aim.x, p.aim.z);
  return true;
}

// ---------------------------------------------------------------- Q / E / R

function ready(world: World, h: HeroEntity, slot: Slot): boolean {
  const t = slot === 'Q' ? h.hc.readyQ : slot === 'E' ? h.hc.readyE : h.hc.readyR;
  return world.tick >= t;
}

function startCooldown(world: World, h: HeroEntity, slot: Slot, seconds: number): void {
  const t = world.tick + secondsToTicks(seconds);
  if (slot === 'Q') h.hc.readyQ = t;
  else if (slot === 'E') h.hc.readyE = t;
  else h.hc.readyR = t;
}

/** Seconds until Q, E, R are ready (snapshot `abilityCooldowns`). */
export function heroCooldowns(world: World, h: HeroEntity): number[] {
  return [h.hc.readyQ, h.hc.readyE, h.hc.readyR].map((t) => Math.max(0, t - world.tick) * TICK_DT);
}

/** Thief within 6 m of the enemy core: R is Plant Charge (ATT only, TECH_PLAN §7.2). */
export function canPlantCharge(world: World, h: HeroEntity): boolean {
  if (h.heroClass !== 'thief' || h.side !== 'ATT') return false;
  const core = world.entities.get(world.coreId);
  if (!core || core.kind !== 'Structure' || !isStructureTargetable(core)) return false;
  return distToRect(h.pos.x, h.pos.z, core.rect) <= T.plantCharge.coreRange;
}

/**
 * Casts the ability in `slot` at `aim` (a ground point; the player's crosshair point or the AI's
 * target). Returns true when it fired. AI-controlled heroes never cast R (TECH_PLAN §7.1).
 */
export function castHeroAbility(world: World, h: HeroEntity, slot: Slot, aim: Vec3): boolean {
  if (!h.alive || !ready(world, h, slot) || h.hc.channel || h.hc.dash) return false;
  if (hasStatus(h.statuses, 'stun', world.tick)) return false;
  if (slot === 'R' && !h.controlled) return false;
  const fired = castInner(world, h, slot, aim);
  if (fired && h.heroClass === 'thief' && slot !== 'R') breakStealth(h);
  return fired;
}

function castInner(world: World, h: HeroEntity, slot: Slot, aim: Vec3): boolean {
  // Heroes keep only their basic Q ability (user change 2026-12-02); E and R are disabled.
  if (slot !== 'Q') return false;
  switch (h.heroClass) {
    case 'knight':
      if (slot === 'Q') return shieldBash(world, h);
      if (slot === 'E') return warCry(world, h);
      return charge(world, h);
    case 'archer':
      if (slot === 'Q') return volley(world, h);
      if (slot === 'E') return fireArrow(world, h, aim);
      return arrowRain(world, h, aim);
    case 'mage':
      if (slot === 'Q') return fireball(world, h, aim);
      if (slot === 'E') return iceBlast(world, h, aim);
      return meteor(world, h, aim);
    case 'thief':
      if (slot === 'Q') return h.side === 'ATT' ? disarmTraps(world, h) : layTrap(world, h);
      if (slot === 'E')
        return h.side === 'ATT' ? sabotageDefense(world, h) : sabotageSiege(world, h);
      return canPlantCharge(world, h) ? startPlantCharge(world, h) : smokeBomb(world, h);
  }
}

/** Shield Bash: cone 3 m, 40 dmg, knockback 4 m, stun 1.5 s, cd 10. */
function shieldBash(world: World, h: HeroEntity): boolean {
  const b = K.shieldBash;
  const src = heroSource(world, h, b.damage, false);
  for (const v of enemiesInArc(world, h, b.range, b.arcDeg)) {
    const dealt = hit(world, v, src, 'melee');
    heroHitEvent(world, h.id, v, v.pos.x, v.pos.z, dealt);
    if (!v.alive) continue;
    stun(world, v, b.stun, h.id);
    knock(world, v, v.pos.x - h.pos.x, v.pos.z - h.pos.z, b.knockback);
  }
  startCooldown(world, h, 'Q', b.cooldown);
  abilityEvent(
    world,
    h,
    'shieldBash',
    h.pos.x + Math.sin(h.rot) * b.range,
    h.pos.z + Math.cos(h.rot) * b.range,
  );
  return true;
}

/** War Cry: allies within 10 m +20 % speed, +25 % damage for 6 s, cd 20. */
function warCry(world: World, h: HeroEntity): boolean {
  const w = K.warCry;
  for (const a of alliesNear(world, h, w.radius)) {
    applyStatus(a.statuses, 'buff', world.tick, secondsToTicks(w.seconds), w.speed, w.damage, h.id);
  }
  startCooldown(world, h, 'E', w.cooldown);
  abilityEvent(world, h, 'warCry', h.pos.x, h.pos.z);
  return true;
}

/** Charge: 12 m dash over 1.2 s (resolved by the hero update), cd 60. */
function charge(world: World, h: HeroEntity): boolean {
  const c = K.charge;
  h.hc.dash = {
    untilTick: world.tick + secondsToTicks(c.seconds),
    dirX: Math.sin(h.rot),
    dirZ: Math.cos(h.rot),
    hit: [],
  };
  startCooldown(world, h, 'R', c.cooldown);
  abilityEvent(
    world,
    h,
    'charge',
    h.pos.x + Math.sin(h.rot) * c.distance,
    h.pos.z + Math.cos(h.rot) * c.distance,
  );
  return true;
}

/** Structure types the Charge breaks into (walls and gates). */
const CHARGE_STRUCTURES: ReadonlySet<string> = new Set([
  'map_wall',
  'map_wall_weak',
  'map_gate',
  'map_inner_wall',
  'map_inner_gate',
  'woodWall',
  'stoneWall',
  'gate',
]);

/**
 * Charge hits during one dash step: 120 dmg + knockback to each unit on the way (once), 600 dmg
 * to the first enemy wall/gate the knight runs into, which ends the dash.
 */
export function chargeStep(world: World, h: HeroEntity, hitBoxes: readonly number[]): void {
  const dash = h.hc.dash;
  if (!dash) return;
  const c = K.charge;
  const src = heroSource(world, h, c.unitDamage, false);
  for (const v of enemiesNear(world, h, h.pos.x, h.pos.z, c.hitRadius + h.radius)) {
    if (dash.hit.includes(v.id) || !verticalOk(h, v)) continue;
    dash.hit.push(v.id);
    const dealt = hit(world, v, src, 'melee');
    heroHitEvent(world, h.id, v, v.pos.x, v.pos.z, dealt);
    if (v.alive) knock(world, v, dash.dirX, dash.dirZ, c.knockback);
  }
  for (const id of hitBoxes) {
    const s = id ? world.entities.get(id as EntityId) : undefined;
    if (!s || s.kind !== 'Structure' || s.side === h.side || !CHARGE_STRUCTURES.has(s.type))
      continue;
    if (!isStructureTargetable(s)) continue;
    const dealt = hit(world, s, heroSource(world, h, c.structureDamage, false), 'melee');
    heroHitEvent(world, h.id, s, h.pos.x, h.pos.z, dealt);
    h.hc.dash = null;
    return;
  }
}

/** Volley: 5 arrows in 1 s, 30 each, cd 8 (fired by the hero update). */
function volley(world: World, h: HeroEntity): boolean {
  h.hc.volley = { left: A.volley.arrows, nextTick: world.tick };
  startCooldown(world, h, 'Q', A.volley.cooldown);
  const { dir } = heroEye(h);
  abilityEvent(world, h, 'volley', h.pos.x + dir.x * 20, h.pos.z + dir.z * 20);
  return true;
}

/** Fires due volley arrows along the current aim. */
export function volleyStep(world: World, h: HeroEntity): void {
  const v = h.hc.volley;
  if (!v) return;
  const interval = Math.max(1, secondsToTicks(A.volley.seconds / A.volley.arrows));
  while (v.left > 0 && world.tick >= v.nextTick) {
    shoot(world, h, 'arrow', A.bow.speed, heroSource(world, h, A.volley.damage, true), {
      gravity: A.bow.gravity,
    });
    v.left--;
    v.nextTick += interval;
  }
  if (v.left <= 0) h.hc.volley = null;
}

/** Direction from the eye to a point. */
function dirTo(h: HeroEntity, p: Vec3): Vec3 {
  const { eye } = heroEye(h);
  const dx = p.x - eye.x;
  const dy = p.y - eye.y;
  const dz = p.z - eye.z;
  const l = Math.hypot(dx, dy, dz) || 1;
  return { x: dx / l, y: dy / l, z: dz / l };
}

/** Fire Arrow: 60 + burn 15/s 5 s; ×3 vs wood walls, built gates, ladders, siege; cd 12. */
function fireArrow(world: World, h: HeroEntity, aim: Vec3): boolean {
  const f = A.fireArrow;
  const src = heroSource(world, h, f.damage, true);
  src.effects = [{ status: 'burn', value: f.burnDps, seconds: f.burnSeconds }];
  src.vsTargetMult = {
    woodWall: f.bonusMult,
    gate: f.bonusMult,
    ladder: f.bonusMult,
    ram: f.bonusMult,
    catapult: f.bonusMult,
    siegeTower: f.bonusMult,
  };
  const p = shoot(world, h, 'arrow', A.bow.speed, src, {
    gravity: A.bow.gravity,
    dir: h.controlled ? undefined : dirTo(h, aim),
  });
  startCooldown(world, h, 'E', f.cooldown);
  abilityEvent(world, h, 'fireArrow', p.aim.x, p.aim.z);
  return true;
}

/** Arrow Rain: point ≤ 50 m, after 1.5 s, r10, 50 dps for 5 s, cd 60. */
function arrowRain(world: World, h: HeroEntity, aim: Vec3): boolean {
  const a = A.arrowRain;
  const p = clampToRange(h, aim, a.range);
  const start = world.tick + secondsToTicks(a.delay);
  spawnAreaEffect(world, 'arrowRain', h.side, h.id, p.x, p.z, a.radius, {
    startTick: start,
    endTick: start + secondsToTicks(a.seconds),
    unitDps: a.dps * heroDamageMult(world, h),
    structureDps: 0,
    onlyLayer: null,
  });
  startCooldown(world, h, 'R', a.cooldown);
  abilityEvent(world, h, 'arrowRain', p.x, p.z);
  return true;
}

/** Fireball: 90 dmg AoE r4, range 40, cd 7. */
function fireball(world: World, h: HeroEntity, aim: Vec3): boolean {
  const f = M.fireball;
  const p = shoot(world, h, 'magic', f.speed, heroSource(world, h, f.damage, true), {
    aoeRadius: f.radius,
    range: f.range,
    knockback: COMBAT.explosionKnockback.fireball,
    dir: h.controlled ? undefined : dirTo(h, aim),
  });
  startCooldown(world, h, 'Q', f.cooldown);
  abilityEvent(world, h, 'fireball', p.aim.x, p.aim.z);
  return true;
}

/** Ice Blast: point ≤ 25 m, r6 slow 50 % 3 s, inner r2.5 also stun 1.5 s, cd 14. */
function iceBlast(world: World, h: HeroEntity, aim: Vec3): boolean {
  const b = M.iceBlast;
  const p = clampToRange(h, aim, b.range);
  for (const v of enemiesNear(world, h, p.x, p.z, b.radius)) {
    applyStatus(v.statuses, 'slow', world.tick, secondsToTicks(b.slowSeconds), b.slow, 0, h.id);
    if (Math.hypot(v.pos.x - p.x, v.pos.z - p.z) <= b.innerRadius + v.radius) {
      stun(world, v, b.stun, h.id);
    }
    heroHitEvent(world, h.id, v, v.pos.x, v.pos.z);
  }
  startCooldown(world, h, 'E', b.cooldown);
  abilityEvent(world, h, 'iceBlast', p.x, p.z);
  return true;
}

/** Meteor: point ≤ 45 m, 2.5 s delay, r7, 400 to units, 1200 to structures, cd 75. */
function meteor(world: World, h: HeroEntity, aim: Vec3): boolean {
  const m = M.meteor;
  const p = clampToRange(h, aim, m.range);
  const mult = heroDamageMult(world, h);
  const start = world.tick + secondsToTicks(m.delay);
  spawnAreaEffect(world, 'meteor', h.side, h.id, p.x, p.z, m.radius, {
    startTick: start,
    endTick: start + 1,
    unitDps: 0,
    structureDps: 0,
    onlyLayer: null,
    burst: {
      unitDamage: m.unitDamage * mult,
      structureDamage: m.structureDamage * mult,
      coreOnly: false,
      knockback: COMBAT.explosionKnockback.meteor,
    },
  });
  startCooldown(world, h, 'R', m.cooldown);
  abilityEvent(world, h, 'meteor', p.x, p.z);
  return true;
}

/** ATT Thief Q — Disarm Traps: reveal and disable DEF traps within 8 m for the round, cd 15. */
function disarmTraps(world: World, h: HeroEntity): boolean {
  const r = T.disarmTraps.radius;
  for (const s of world.entities.values()) {
    if (s.kind !== 'Structure' || !s.trap || !s.alive || s.side === h.side) continue;
    if (distToRect(h.pos.x, h.pos.z, s.rect) > r) continue;
    s.trap.disabledUntil = Infinity;
    s.revealedToAtt = true;
    world.reveal.revealed.add(s.id);
  }
  startCooldown(world, h, 'Q', T.disarmTraps.cooldown);
  abilityEvent(world, h, 'disarmTraps', h.pos.x, h.pos.z);
  return true;
}

/** DEF Thief Q — Lay Trap: free 2×2 spikes at the feet, max 5 active, cd 20. */
function layTrap(world: World, h: HeroEntity): boolean {
  if (h.layer !== 0 || !h.body.grounded) return false;
  h.hc.trapIds = h.hc.trapIds.filter((id) => world.entities.get(id)?.alive === true);
  if (h.hc.trapIds.length >= T.layTrap.maxActive) return false;
  const nav = world.nav;
  const N = nav.size;
  const x0 = Math.round(h.pos.x) - 1;
  const z0 = Math.round(h.pos.z) - 1;
  if (x0 < 0 || z0 < 0 || x0 + 2 > N || z0 + 2 > N) return false;
  const rect = { x0, z0, x1: x0 + 2, z1: z0 + 2 };
  const cells: number[] = [];
  for (let z = z0; z < z0 + 2; z++) {
    for (let x = x0; x < x0 + 2; x++) {
      const c = z * N + x;
      if (nav.walkable[c] !== 1 || nav.structAt[c] !== 0) return false;
      cells.push(c);
    }
  }
  for (const s of world.entities.values()) {
    if (s.kind !== 'Structure' || !s.alive || !s.trap || s.layer !== 0) continue;
    if (s.rect.x0 < rect.x1 && rect.x0 < s.rect.x1 && s.rect.z0 < rect.z1 && rect.z0 < s.rect.z1) {
      return false;
    }
  }
  const trap = createStructure(world, 'spikes', h.side, cells, rect);
  h.hc.trapIds.push(trap.id);
  startCooldown(world, h, 'Q', T.layTrap.cooldown);
  abilityEvent(world, h, 'layTrap', trap.pos.x, trap.pos.z);
  return true;
}

/**
 * ATT Thief E — Sabotage (≤ 5 m): the nearest DEF tower is disabled 8 s, otherwise the nearest
 * DEF gate opens (passable for all) for 6 s, cd 25.
 */
function sabotageDefense(world: World, h: HeroEntity): boolean {
  const s = T.sabotage;
  let tower: StructureEntity | null = null;
  let gate: StructureEntity | null = null;
  let td = Infinity;
  let gd = Infinity;
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || e.side === h.side || !isStructureTargetable(e)) continue;
    const d = distToRect(h.pos.x, h.pos.z, e.rect);
    if (d > s.range) continue;
    if (e.turret && d < td) {
      td = d;
      tower = e;
    } else if (e.gate && !e.open && d < gd) {
      gd = d;
      gate = e;
    }
  }
  const target = tower ?? gate;
  if (!target) return false;
  if (tower) stun(world, tower, s.towerSeconds, h.id);
  else if (gate) {
    setGateOpen(world, gate, true);
    gate.openUntil = world.tick + secondsToTicks(s.gateSeconds);
  }
  startCooldown(world, h, 'E', s.cooldown);
  abilityEvent(world, h, 'sabotage', target.pos.x, target.pos.z);
  return true;
}

/** DEF Thief E — Sabotage siege machine (≤ 5 m): stopped and disarmed 6 s, cd 25. */
function sabotageSiege(world: World, h: HeroEntity): boolean {
  const s = T.sabotage;
  const siege: readonly string[] = SIEGE_UNIT_TYPES;
  let best: UnitEntity | null = null;
  let bd = Infinity;
  world.grid.query(h.pos.x, h.pos.z, s.range + 4, (_i, u) => {
    if (!u.alive || u.side === h.side || !siege.includes(u.type)) return;
    const d = Math.hypot(u.pos.x - h.pos.x, u.pos.z - h.pos.z) - u.radius;
    if (d <= s.range && d < bd) {
      bd = d;
      best = u;
    }
  });
  const target = best as UnitEntity | null;
  if (!target) return false;
  stun(world, target, s.siegeSeconds, h.id);
  startCooldown(world, h, 'E', s.cooldown);
  abilityEvent(world, h, 'sabotage', target.pos.x, target.pos.z);
  return true;
}

/** Smoke Bomb: invisible 8 s (breaks on attack), shared cd 75. */
function smokeBomb(world: World, h: HeroEntity): boolean {
  const s = T.smokeBomb;
  applyStatus(h.statuses, 'invisible', world.tick, secondsToTicks(s.seconds), 1, 0, h.id);
  startCooldown(world, h, 'R', s.cooldown);
  abilityEvent(world, h, 'smokeBomb', h.pos.x, h.pos.z);
  return true;
}

/** Plant Charge: 2.5 s channel (resolved by the hero update). */
function startPlantCharge(world: World, h: HeroEntity): boolean {
  h.hc.channel = { untilTick: world.tick + secondsToTicks(T.plantCharge.channel) };
  abilityEvent(world, h, 'plantCharge', h.pos.x, h.pos.z);
  return true;
}

/**
 * Channel progress: a stun cancels it; when it completes the charge is planted (explodes after
 * 5 s for 900 core damage) and the shared R cooldown starts.
 */
export function channelStep(world: World, h: HeroEntity): void {
  const ch = h.hc.channel;
  if (!ch) return;
  if (hasStatus(h.statuses, 'stun', world.tick) || !canPlantCharge(world, h)) {
    h.hc.channel = null;
    return;
  }
  if (world.tick < ch.untilTick) return;
  h.hc.channel = null;
  const pc = T.plantCharge;
  const start = world.tick + secondsToTicks(pc.fuse);
  const a = spawnAreaEffect(world, 'charge', h.side, h.id, h.pos.x, h.pos.z, 0, {
    startTick: start,
    endTick: start + 1,
    unitDps: 0,
    structureDps: 0,
    onlyLayer: null,
    burst: {
      unitDamage: 0,
      structureDamage: pc.coreDamage * heroDamageMult(world, h),
      coreOnly: true,
    },
  });
  startCooldown(world, h, 'R', T.smokeBomb.cooldown);
  world.events.push({
    t: 'charge_planted',
    id: a.id,
    heroId: h.id,
    x: h.pos.x,
    z: h.pos.z,
    fuse: pc.fuse,
  });
}

/** Thief focus (RMB): reveals DEF traps within 8 m to ATT (TECH_PLAN §7.2). */
export function focusStep(world: World, h: HeroEntity): void {
  if (h.side !== 'ATT') return;
  for (const s of world.entities.values()) {
    if (s.kind !== 'Structure' || !s.trap || !s.alive || s.side === h.side) continue;
    if (distToRect(h.pos.x, h.pos.z, s.rect) <= T.focus.radius) world.reveal.revealed.add(s.id);
  }
}

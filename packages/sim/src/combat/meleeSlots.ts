import { COMBAT } from '@siege/shared';
import type { HeroEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { attackRange, dropTarget, inAttackRange } from './targeting';

/**
 * Melee engagement slots (UNIT_CONTROL v1.2 C4). A unit or hero target has rings of attack
 * slots around it, as many rings as fit inside the attacker's reach; each ring holds as many
 * attacker discs as fit on it. Melee attackers claim the free slot nearest to them and walk
 * to it instead of the target's centre, so a crowd spreads around the target instead of
 * piling up behind the front unit. An attacker without a slot retries every
 * `meleeSlotRetryTicks`; an auto-engaging one retargets at once (the full target is ignored
 * for a while), an ordered one waits `meleeSlotWait` m from the target.
 * Structures have no slots (walls are long; the obstruction logic handles them).
 */

type Body = UnitEntity | HeroEntity;

interface Slot {
  ring: number;
  idx: number;
  x: number;
  z: number;
}

/** Rings: the first touches the target, the last sits at the attacker's reach (minus 0.15 m). */
function ringCount(u: UnitEntity): number {
  const span = attackRange(u) - 0.15 - COMBAT.meleeSlotGap;
  return Math.max(1, Math.floor(span / (2 * u.radius * 0.95)) + 1);
}

function ringRadius(u: UnitEntity, t: Body, ring: number): number {
  const n = ringCount(u);
  const span = Math.max(0, attackRange(u) - 0.15 - COMBAT.meleeSlotGap);
  return t.radius + u.radius + COMBAT.meleeSlotGap + (n > 1 ? (ring * span) / (n - 1) : 0);
}

function slotsOnRing(u: UnitEntity, t: Body, ring: number): number {
  const r = ringRadius(u, t, ring);
  return Math.max(3, Math.floor((2 * Math.PI * r) / (2 * u.radius * COMBAT.meleeSlotWidth)));
}

/** World position of slot (ring, idx) around the target; rings are staggered by half a slot. */
export function slotPoint(u: UnitEntity, t: Body, ring: number, idx: number): Slot {
  const r = ringRadius(u, t, ring);
  const n = slotsOnRing(u, t, ring);
  const a = ((idx + (ring % 2) * 0.5) / n) * 2 * Math.PI;
  return { ring, idx, x: t.pos.x + Math.sin(a) * r, z: t.pos.z + Math.cos(a) * r };
}

const key = (ring: number, idx: number): number => ring * 1024 + idx;

function slotOpen(world: World, u: UnitEntity, x: number, z: number): boolean {
  const nav = world.nav;
  const N = nav.size;
  if (x < 0 || z < 0 || x >= N || z >= N) return false;
  return nav.isOpen(nav.nodeAt(u.layer, x, z), u.side);
}

function clearSlot(u: UnitEntity): void {
  u.combat.slotTargetId = 0;
  u.combat.slotRing = -1;
}

/** Melee target of `u` that uses slots, or null. */
export function slotTarget(world: World, u: UnitEntity): Body | null {
  const c = u.combat;
  if (!u.alive || !u.attack || u.attack.kind !== 'melee' || !c.targetId) return null;
  const t = world.entities.get(c.targetId);
  if (!t || !t.alive || (t.kind !== 'Unit' && t.kind !== 'Hero')) return null;
  return t;
}

/** Runs after targeting, before attacks and movement (once per tick, unit-id order). */
export function updateMeleeSlots(world: World): void {
  const now = world.tick;
  const claimed = new Map<number, Set<number>>();
  const want: UnitEntity[] = [];
  const claim = (tid: number, k: number): boolean => {
    let s = claimed.get(tid);
    if (!s) claimed.set(tid, (s = new Set()));
    if (s.has(k)) return false;
    s.add(k);
    return true;
  };
  for (const u of world.units) {
    const t = slotTarget(world, u);
    const c = u.combat;
    if (!t) {
      if (c.slotTargetId) clearSlot(u);
      continue;
    }
    if (c.slotTargetId === t.id && c.slotRing >= 0) {
      const p = slotPoint(u, t, c.slotRing, c.slotIdx);
      let keep = slotOpen(world, u, p.x, p.z);
      if (keep && now - c.slotCheckTick >= COMBAT.meleeSlotRetryTicks) {
        // Not getting closer to a slot it cannot reach yet (walled off by other attackers):
        // give it up and pick again, avoiding this one.
        const d = Math.hypot(p.x - u.pos.x, p.z - u.pos.z);
        if (!inAttackRange(u, t) && d > 0.5 && d > c.slotCheckDist - COMBAT.stallMinGain) {
          keep = false;
          c.slotBad = key(c.slotRing, c.slotIdx);
        }
        c.slotCheckTick = now;
        c.slotCheckDist = d;
      }
      if (keep && claim(t.id, key(c.slotRing, c.slotIdx))) continue;
      c.slotRing = -1;
      c.slotTryTick = -1e9;
    }
    if (c.slotTargetId !== t.id) {
      c.slotTargetId = t.id;
      c.slotRing = -1;
      c.slotTryTick = -1e9;
      c.slotBad = -1;
    }
    if (now - c.slotTryTick >= COMBAT.meleeSlotRetryTicks) want.push(u);
  }
  for (const u of want) {
    const t = slotTarget(world, u)!;
    const c = u.combat;
    c.slotTryTick = now;
    const taken = claimed.get(t.id);
    let best: Slot | null = null;
    let bestD = Infinity;
    const rings = ringCount(u);
    for (let ring = 0; ring < rings; ring++) {
      const n = slotsOnRing(u, t, ring);
      for (let i = 0; i < n; i++) {
        if (taken?.has(key(ring, i)) || key(ring, i) === c.slotBad) continue;
        const p = slotPoint(u, t, ring, i);
        if (!slotOpen(world, u, p.x, p.z)) continue;
        // Inner rings first (by a cost per ring), then the nearest slot.
        const d =
          Math.hypot(p.x - u.pos.x, p.z - u.pos.z) +
          (c.slotBad < 0 ? ring * COMBAT.meleeOuterRingCost : 0);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
    }
    if (best) {
      claim(t.id, key(best.ring, best.idx));
      c.slotRing = best.ring;
      c.slotIdx = best.idx;
      c.slotCheckTick = now;
      c.slotCheckDist = Math.hypot(best.x - u.pos.x, best.z - u.pos.z);
    } else if (!c.forced && !inAttackRange(u, t)) {
      // C4: no slot left: take another enemy (this one is ignored for a while).
      dropTarget(world, u);
      clearSlot(u);
    }
  }
}

/** Where a melee unit walks to engage `t`: its slot, a waiting spot, or the target itself. */
export function meleeApproach(
  world: World,
  u: UnitEntity,
  t: Body,
): { x: number; z: number; wait: boolean } {
  const c = u.combat;
  if (c.slotTargetId === t.id && c.slotRing >= 0) {
    const p = slotPoint(u, t, c.slotRing, c.slotIdx);
    // A slot on the far side: orbit outside the ring instead of walking through the crowd.
    const ua = Math.atan2(u.pos.x - t.pos.x, u.pos.z - t.pos.z);
    const sa = Math.atan2(p.x - t.pos.x, p.z - t.pos.z);
    const diff = Math.atan2(Math.sin(sa - ua), Math.cos(sa - ua));
    if (Math.abs(diff) > COMBAT.meleeOrbitAngle) {
      const r = ringRadius(u, t, ringCount(u) - 1) + 3 * u.radius;
      const a = ua + Math.sign(diff) * COMBAT.meleeOrbitAngle;
      return { x: t.pos.x + Math.sin(a) * r, z: t.pos.z + Math.cos(a) * r, wait: false };
    }
    return { x: p.x, z: p.z, wait: false };
  }
  if (c.slotTargetId === t.id && c.forced) {
    const dx = u.pos.x - t.pos.x;
    const dz = u.pos.z - t.pos.z;
    const l = Math.hypot(dx, dz) || 1;
    const r = t.radius + u.radius + COMBAT.meleeSlotWait;
    return { x: t.pos.x + (dx / l) * r, z: t.pos.z + (dz / l) * r, wait: true };
  }
  void world;
  return { x: t.pos.x, z: t.pos.z, wait: false };
}

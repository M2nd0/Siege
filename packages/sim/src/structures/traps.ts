import { STRUCTURE_STATS, UNIT_STATS, type TrapStats } from '@siege/shared';
import { spawnAreaEffect } from '../abilities/areaEffects';
import { applyDamage } from '../combat/damage';
import { applyStatus } from '../combat/status';
import type { HeroEntity, StructureEntity, UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';
import { removeStructure } from './structures';

type TrapVictim = UnitEntity | HeroEntity;

const isHeavy = (u: TrapVictim): boolean =>
  u.kind === 'Unit' && UNIT_STATS[u.type].size !== 'infantry';

function inFootprint(s: StructureEntity, u: TrapVictim): boolean {
  const r = s.rect;
  return u.pos.x >= r.x0 && u.pos.x < r.x1 && u.pos.z >= r.z0 && u.pos.z < r.z1;
}

/** Enemy ground units and heroes that can trigger / be affected by this trap. */
function victimsOf(world: World, s: StructureEntity, tr: TrapStats): TrapVictim[] {
  const out: TrapVictim[] = [];
  const reach = tr.triggerRadius > 0 ? tr.triggerRadius + 2 : 3;
  const test = (u: TrapVictim): void => {
    if (tr.ignoresHeavy && isHeavy(u)) return;
    const inside =
      tr.triggerRadius > 0
        ? Math.hypot(u.pos.x - s.pos.x, u.pos.z - s.pos.z) <= tr.triggerRadius
        : inFootprint(s, u);
    if (inside) out.push(u);
  };
  world.grid.query(s.pos.x, s.pos.z, reach, (_i, u) => {
    if (!u.alive || u.side === s.side || u.layer !== 0 || u.move.link) return;
    test(u);
  });
  for (const h of world.heroList) {
    if (!h.alive || h.side === s.side || h.layer !== 0 || h.body.climb) continue;
    // Burning oil drops on the ground below; footprint traps need the hero standing on them.
    if (tr.triggerRadius === 0 && !h.body.grounded) continue;
    test(h);
  }
  return out;
}

function fire(world: World, s: StructureEntity, tr: TrapStats, victims: TrapVictim[]): void {
  const src = { id: s.id, side: s.side, x: s.pos.x, z: s.pos.z };
  const now = world.tick;
  if (tr.areaDps > 0) {
    spawnAreaEffect(world, 'oil', s.side, s.id, s.pos.x, s.pos.z, tr.areaRadius, {
      startTick: now,
      endTick: now + secondsToTicks(tr.areaSeconds),
      unitDps: tr.areaDps,
      structureDps: 0,
      onlyLayer: 0,
    });
  }
  for (const u of victims) {
    if (tr.damage > 0) applyDamage(world, u, tr.damage, src, 'trap');
    if (tr.slow > 0) {
      applyStatus(u.statuses, 'slow', now, secondsToTicks(tr.slowSeconds), tr.slow, 0, s.id);
    }
    if (tr.killsInfantry) {
      if (u.kind === 'Unit') applyDamage(world, u, u.hp, src, 'trap');
      else {
        // Trapdoor vs hero: damage and a stun (TECH_PLAN §6.4).
        applyDamage(world, u, tr.heroDamage, src, 'trap');
        if (u.alive) applyStatus(u.statuses, 'stun', now, secondsToTicks(tr.heroStun), 1, 0, s.id);
      }
    }
  }
}

/**
 * Traps (TECH_PLAN §5.5, §6.4) trigger on the first enemy ground unit that enters the
 * footprint (burning oil: within its trigger radius), affect every enemy inside, use a
 * charge, rearm after `rearm` seconds and are removed at 0 charges. A triggered trap is
 * revealed to ATT for the rest of the round. Heroes on the ground trigger traps too.
 */
export function updateTraps(world: World): void {
  const now = world.tick;
  for (const s of world.entities.values()) {
    if (s.kind !== 'Structure' || !s.trap || !s.alive) continue;
    if (now < s.trap.disabledUntil) continue;
    const tr = STRUCTURE_STATS[s.type].trap!;
    const state = s.trap;
    const victims = victimsOf(world, s, tr);
    if (now < state.readyTick) {
      // Forget units that left; units entering now still count once it is ready again.
      state.inside = state.inside.filter((id) => victims.some((u) => u.id === id));
      continue;
    }
    const entered =
      tr.triggerRadius > 0 ? victims.length > 0 : victims.some((u) => !state.inside.includes(u.id));
    state.inside = victims.map((u) => u.id);
    if (!entered) continue;
    fire(world, s, tr, victims);
    state.readyTick = now + Math.max(1, secondsToTicks(tr.rearm));
    s.revealedToAtt = true;
    world.events.push({ t: 'trap_triggered', id: s.id });
    if (--state.charges <= 0) removeStructure(world, s);
  }
}

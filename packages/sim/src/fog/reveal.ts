import { FOG, type EntityId, type Side, type ViewEntity } from '@siege/shared';
import type { Entity, StructureEntity } from '../world/entities';
import type { World } from '../world/world';

/**
 * ATT reveal state for hidden DEF structures (TECH_PLAN §5.10): once revealed, a structure stays
 * visible for the rest of the round, showing its last-known state while out of vision. Built
 * per round (a new round creates a new world).
 */
export interface RevealState {
  revealed: Set<EntityId>;
  /** Last state ATT saw of each revealed structure (also after it was destroyed unseen). */
  lastKnown: Map<EntityId, ViewEntity>;
}

export function newReveal(): RevealState {
  return { revealed: new Set(), lastKnown: new Map() };
}

/** Any footprint cell of the structure is in the side's vision. */
export function structureInVision(world: World, s: StructureEntity, side: Side = 'ATT'): boolean {
  const N = world.map.size;
  for (const c of s.cells) {
    if (world.vis.isVisible(side, (c % N) + 0.5, Math.floor(c / N) + 0.5)) return true;
  }
  return world.vis.isVisible(side, s.pos.x, s.pos.z);
}

/** ATT knows this DEF structure: never hidden, revealed this round, or a triggered trap. */
export function isKnownToAtt(world: World, s: StructureEntity): boolean {
  return !s.hiddenFromAtt || s.revealedToAtt || world.reveal.revealed.has(s.id);
}

function trapSpotted(world: World, s: StructureEntity): boolean {
  const ru = FOG.att.trapRevealUnit;
  const rt = FOG.att.trapRevealThief;
  for (const e of world.entities.values()) {
    if (!e.alive || e.side !== 'ATT') continue;
    if (e.kind === 'Unit' && !e.underground) {
      if (Math.hypot(e.pos.x - s.pos.x, e.pos.z - s.pos.z) <= ru + e.radius) return true;
    } else if (e.kind === 'Hero' && e.heroClass === 'thief') {
      if (Math.hypot(e.pos.x - s.pos.x, e.pos.z - s.pos.z) <= rt) return true;
    }
  }
  return false;
}

/**
 * Reveals hidden DEF structures that are in ATT vision (traps additionally need an ATT unit
 * within 4 m or an ATT Thief within 8 m, or to have triggered). Runs after each visibility
 * recompute.
 */
export function updateReveal(world: World): void {
  const rv = world.reveal;
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || e.side !== 'DEF' || !e.alive || !e.hiddenFromAtt) continue;
    if (rv.revealed.has(e.id)) continue;
    if (e.revealedToAtt) {
      rv.revealed.add(e.id);
      continue;
    }
    if (!structureInVision(world, e)) continue;
    if (e.trap && !trapSpotted(world, e)) continue;
    rv.revealed.add(e.id);
  }
}

/**
 * Line of sight for AI targeting (TECH_PLAN §5.4, DECISIONS "LOS"): an enemy is a valid AI
 * target only while it is visible to the attacker's side. Structures count as visible when any
 * footprint cell is in vision (for ATT they must also be known).
 */
export function seenBySide(world: World, side: Side, e: Entity): boolean {
  if (e.kind === 'Structure') {
    const s = e;
    if (side === 'ATT' && s.side === 'DEF' && !isKnownToAtt(world, s)) return false;
    return structureInVision(world, s, side);
  }
  return world.vis.isVisible(side, e.pos.x, e.pos.z);
}

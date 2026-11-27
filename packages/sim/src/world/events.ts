import type { EntityId, Side } from '@siege/shared';

export type DeathCause = 'melee' | 'projectile' | 'aoe' | 'burn' | 'fall' | 'other';

/** Simulation events drained by server/client each tick (TECH_PLAN §5.1, §8.3). */
export type SimEvent =
  | { t: 'damage'; id: EntityId; sourceId: EntityId | 0; amount: number; x: number; z: number }
  | {
      t: 'death';
      id: EntityId;
      cause: DeathCause;
      killerSide: Side | null;
      impulse: { x: number; y: number; z: number };
    }
  | { t: 'knockback'; id: EntityId; dirX: number; dirZ: number; meters: number }
  | { t: 'attack'; id: EntityId; targetId: EntityId }
  | { t: 'structure_stage'; id: EntityId; stage: number }
  | { t: 'breach'; id: EntityId };

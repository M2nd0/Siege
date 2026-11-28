import type { AbilityId, EntityId, Phase, PlayerIdx, RouteId, Side } from '@siege/shared';

export type DeathCause =
  'melee' | 'projectile' | 'aoe' | 'burn' | 'fall' | 'trap' | 'ability' | 'other';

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
  | { t: 'breach'; id: EntityId }
  | { t: 'bounty'; side: Side; amount: number; reason: string }
  | { t: 'wave_sent'; waveId: number; route: RouteId; size: number }
  | { t: 'wave_incoming'; waveId: number; route: RouteId }
  | { t: 'wave_repelled'; waveId: number }
  | { t: 'wave_dissolved'; waveId: number }
  | { t: 'ladder_placed'; id: EntityId; segmentId: EntityId }
  | { t: 'tower_docked'; id: EntityId; segmentId: EntityId }
  | { t: 'tunnel_open' }
  | { t: 'tunnel_detected' }
  | { t: 'trap_triggered'; id: EntityId }
  | { t: 'ability'; ability: AbilityId; x: number; z: number; targetId: EntityId | 0 }
  | { t: 'rebuilt'; id: EntityId }
  | { t: 'reinforcements'; gateId: EntityId; count: number }
  | { t: 'phase'; phase: Phase; round: number }
  | { t: 'round_end'; round: number; winner: PlayerIdx; reason: RoundEndReason }
  | { t: 'match_end'; winner: PlayerIdx | null; reason: MatchEndReason };

/** Why a round ended (TECH_PLAN §5.11, §5.12). */
export type RoundEndReason = 'core' | 'time' | 'surrender';
/** Why a match ended (TECH_PLAN §5.11, §5.12). */
export type MatchEndReason =
  'score' | 'rounds' | 'tiebreak' | 'surrender' | 'disconnect' | 'aborted';

import type {
  AbilityId,
  EntityId,
  HeroClass,
  Phase,
  PlayerIdx,
  RouteId,
  Side,
  UnitType,
} from '@siege/shared';
import type { BlockCause } from './entities';

/** Hero attacks and abilities named in `hero_ability` events (TECH_PLAN §7.2). */
export type HeroAbilityId =
  | 'sword'
  | 'bow'
  | 'bolt'
  | 'dagger'
  | 'shieldBash'
  | 'warCry'
  | 'charge'
  | 'volley'
  | 'fireArrow'
  | 'arrowRain'
  | 'fireball'
  | 'iceBlast'
  | 'meteor'
  | 'disarmTraps'
  | 'layTrap'
  | 'sabotage'
  | 'smokeBomb'
  | 'plantCharge'
  | 'dodge';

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
      /** Structure type when a structure died (challenge stats). */
      structure?: string;
      impulse: { x: number; y: number; z: number };
    }
  | { t: 'knockback'; id: EntityId; dirX: number; dirZ: number; meters: number }
  | { t: 'attack'; id: EntityId; targetId: EntityId }
  | { t: 'structure_stage'; id: EntityId; stage: number }
  | { t: 'breach'; id: EntityId }
  /** BATTLE extended after the first outer wall / main gate breach (once per round). */
  | { t: 'battle_extended'; seconds: number }
  /** A queued unit was paid and spawned (v1.1 §3.3). */
  | { t: 'queue_spawn'; side: Side; id: EntityId; unitType: UnitType }
  /** A construction site finished (v1.1 §3.4). */
  | { t: 'building_done'; id: EntityId; side: Side }
  /** DEF damaged an ATT building: "Camp under attack" + minimap ping, ATT only (v1.1 §5.3). */
  | { t: 'camp_alarm'; id: EntityId; x: number; z: number }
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
  | { t: 'hero_spawn'; id: EntityId; player: PlayerIdx; heroClass: HeroClass; x: number; z: number }
  | {
      t: 'hero_ability';
      heroId: EntityId;
      ability: HeroAbilityId;
      x: number;
      y: number;
      z: number;
      /** Aim / target point. */
      tx: number;
      tz: number;
    }
  | {
      t: 'hero_hit';
      heroId: EntityId;
      targetId: EntityId;
      /** Damage dealt (0 for AoE hits, see the `damage` events). */
      amount: number;
      x: number;
      z: number;
    }
  | { t: 'charge_planted'; id: EntityId; heroId: EntityId; x: number; z: number; fuse: number }
  | { t: 'charge_exploded'; id: EntityId; x: number; z: number }
  | { t: 'hero_mode'; player: PlayerIdx; on: boolean }
  /** A unit's move order ended (UNIT_CONTROL §3 O4, §2 M8). `blocked` = stuck ladder gave up. */
  | {
      t: 'order_result';
      id: EntityId;
      side: Side;
      result: OrderResult;
      /** Only for `blocked`: why (diagnosis). */
      cause?: BlockCause;
      /** Id and kind of the order that ended (0 / 'move' for a bare scenario move). */
      orderId: number;
      kind: 'move' | 'fight' | 'attack' | 'patrol' | 'guard';
      x: number;
      z: number;
    }
  /** A group order was accepted (UNIT_CONTROL v1.2 O3): kind, target point or unit, size. */
  | {
      t: 'order_issued';
      side: Side;
      orderId: number;
      kind: 'move' | 'fight' | 'attack' | 'patrol' | 'guard';
      x: number;
      z: number;
      targetId: EntityId | 0;
      count: number;
      queue: boolean;
    }
  | { t: 'phase'; phase: Phase; round: number }
  | { t: 'round_end'; round: number; winner: PlayerIdx; reason: RoundEndReason }
  | { t: 'match_end'; winner: PlayerIdx | null; reason: MatchEndReason };

/** How a movement order ended (UNIT_CONTROL v1.2 O4). */
export type OrderResult = 'done' | 'blocked' | 'targetDead' | 'cancelled';

/** Why a round ended (TECH_PLAN §5.11, §5.12). */
export type RoundEndReason = 'core' | 'time' | 'surrender';
/** Why a match ended (TECH_PLAN §5.11, §5.12). */
export type MatchEndReason =
  'score' | 'rounds' | 'tiebreak' | 'surrender' | 'disconnect' | 'aborted';

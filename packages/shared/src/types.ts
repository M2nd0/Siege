/** Core shared identifiers (TECH_PLAN §4). */

/** Attacker / defender. */
export type Side = 'ATT' | 'DEF';
export const SIDES: readonly Side[] = ['ATT', 'DEF'] as const;
export const otherSide = (s: Side): Side => (s === 'ATT' ? 'DEF' : 'ATT');

/** Player slot index: P0 or P1. */
export type PlayerIdx = 0 | 1;
export const PLAYERS: readonly PlayerIdx[] = [0, 1] as const;
export const otherPlayer = (p: PlayerIdx): PlayerIdx => (p === 0 ? 1 : 0);

declare const entityIdBrand: unique symbol;
/** Entity id: uint32, increasing per match, never reused (TECH_PLAN §4). */
export type EntityId = number & { readonly [entityIdBrand]: true };

export const MAX_ENTITY_ID = 0xffffffff;

export function toEntityId(n: number): EntityId {
  if (!Number.isInteger(n) || n < 0 || n > MAX_ENTITY_ID) {
    throw new RangeError(`invalid entity id: ${n}`);
  }
  return n as EntityId;
}

/** Allocates monotonically increasing entity ids for one match. */
export class EntityIdAllocator {
  private nextId: number;
  constructor(start = 1) {
    this.nextId = start;
  }
  next(): EntityId {
    const id = toEntityId(this.nextId);
    this.nextId += 1;
    return id;
  }
  peek(): number {
    return this.nextId;
  }
}

/** Gold is always an integer. */
export type Gold = number;

/** Navigation layer: 0 = ground, 1 = wall-walk (TECH_PLAN §5.3). */
export type Layer = 0 | 1;

/** Match phases (TECH_PLAN §5.11). */
export type Phase =
  'LOBBY' | 'PREP' | 'COUNTDOWN' | 'BATTLE' | 'OVERTIME' | 'ROUND_END' | 'MATCH_END';

/** Result of a validated command (TECH_PLAN §5.9). Invalid commands change nothing. */
export type CommandResult =
  | {
      ok: true;
      id?: EntityId;
      ids?: EntityId[];
      /** Units put in the purchase queue. */ queued?: number;
      /** Unit order: id of the new order (same for the whole group). */
      orderId?: number;
      /** M6: the point was not reachable; the marker belongs here instead. */
      approx?: { x: number; z: number };
    }
  | { ok: false; reason: string };

export const OK: CommandResult = { ok: true };
export const reject = (reason: string): CommandResult => ({ ok: false, reason });

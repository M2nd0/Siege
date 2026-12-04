/**
 * Pure helpers for commander orders (UNIT_CONTROL v1.2 §3, §4, §8): state text for the panel
 * (K8), idle test (S3), rally eligibility (§7) and the server-reject reason texts. No DOM.
 */
import {
  BUILDINGS,
  OrderCode,
  UnitState,
  type FormationPreset,
  type ViewEntity,
} from '@siege/shared';

/** What the selection panel prints for a unit (K8). */
export function unitStateText(
  e: Pick<ViewEntity, 'state' | 'ord'>,
  /** Display name of a target id (K8: "Attacking Footman"); undefined when not visible. */
  targetName?: (id: number) => string | undefined,
): string {
  switch (e.state) {
    case UnitState.WAITING_PATH:
      return 'Waiting for path';
    case UnitState.BLOCKED:
      return 'Blocked';
    case UnitState.FIGHTING:
      return 'Fighting';
    case UnitState.ATTACKING:
      if (e.ord?.kind !== OrderCode.ATTACK) return 'Fighting';
      return attackText(e, targetName);
    case UnitState.HOLD:
      return 'Holding';
    case UnitState.CLIMBING:
      return 'Climbing';
    case UnitState.MOVING:
      if (e.ord?.kind === OrderCode.PATROL) return 'Patrolling';
      if (e.ord?.kind === OrderCode.GUARD) return 'Guarding';
      if (e.ord?.kind === OrderCode.FIGHT) return 'Fighting';
      return 'Moving';
    default:
      if (e.ord?.kind === OrderCode.GUARD) return 'Guarding';
      return e.ord ? 'Moving' : 'Idle';
  }
}

function attackText(
  e: Pick<ViewEntity, 'ord'>,
  targetName?: (id: number) => string | undefined,
): string {
  const name = e.ord?.target ? targetName?.(e.ord.target) : undefined;
  return name ? `Attacking ${name}` : 'Attacking';
}

/** "Moving ×12 · Idle ×3", most common first; a single state is printed alone. */
export function summarizeStates(
  list: readonly Pick<ViewEntity, 'state' | 'ord'>[],
  targetName?: (id: number) => string | undefined,
): string {
  const counts = new Map<string, number>();
  for (const e of list) {
    const t = unitStateText(e, targetName);
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const rows = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (rows.length === 1) return rows[0]![0];
  return rows.map(([t, n]) => `${t} ×${n}`).join(' · ');
}

/** S3: no order and not doing anything. */
export function isIdle(e: Pick<ViewEntity, 'state' | 'ord'>): boolean {
  return e.state === UnitState.IDLE && !e.ord;
}

/** §7: buildings that can carry a rally point. */
export function isProductionType(type: string): boolean {
  if (type === 'reinforcementGate') return true;
  const b = (BUILDINGS as Record<string, { role: string } | undefined>)[type];
  return b?.role === 'production';
}

/** F5: the next preset while dragging. */
export function nextPreset(p: FormationPreset): FormationPreset {
  return p === 'line' ? 'column' : p === 'column' ? 'box' : 'line';
}

/** Human-readable order rejection reasons (sim `reject(...)` codes). */
export const ORDER_REASONS: Record<string, string> = {
  units: 'Those units cannot take orders',
  point: 'Invalid target point',
  formation: 'Invalid formation line',
  kind: 'That order is not possible here',
  target: 'Invalid target',
  cannot_attack: 'Cannot attack that target',
  stance: 'Invalid stance',
  no_units: 'No units to command',
};

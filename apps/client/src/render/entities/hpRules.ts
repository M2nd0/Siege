/**
 * HP bar visibility (TECH_PLAN §11.3): always for heroes, siege machines, gates, towers and
 * the core; for walls below 100 %; for infantry only when selected or damaged in the last 3 s.
 */
import { CLIENT, ViewFlag, type ViewEntity } from '@siege/shared';

const ALWAYS: ReadonlySet<string> = new Set([
  'ram',
  'catapult',
  'siegeTower',
  'map_gate',
  'map_inner_gate',
  'gate',
  'reinforcementGate',
  'arrowTower',
  'ballista',
  'magicTower',
  'listeningPost',
  'core',
]);
const WALLS: ReadonlySet<string> = new Set([
  'map_wall',
  'map_wall_weak',
  'map_inner_wall',
  'woodWall',
  'stoneWall',
]);

export function hpBarVisible(
  e: Pick<ViewEntity, 'kind' | 'type' | 'hp' | 'maxHp' | 'flags'>,
  selected: boolean,
  secondsSinceDamage: number,
): boolean {
  if (e.flags & ViewFlag.RUBBLE || e.maxHp <= 0) return false;
  if (e.kind === 'Hero') return true;
  if (ALWAYS.has(e.type)) return true;
  if (WALLS.has(e.type)) return e.hp < e.maxHp;
  if (e.kind === 'Unit') return selected || secondsSinceDamage <= CLIENT.hpBarRecentDamageSec;
  return false;
}

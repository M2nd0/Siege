/**
 * HP bar visibility (TECH_PLAN §11.3): always for heroes, siege machines, gates, towers and
 * the core; for walls below 100 %; for infantry only when selected or damaged in the last 3 s.
 * The Low preset (`mode` 'important') draws bars for heroes and structures only.
 */
import { ANIM_LOD, CLIENT, ViewFlag, type ViewEntity } from '@siege/shared';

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
  mode: 'all' | 'important' = 'all',
  /** K4: Alt held shows every bar. */
  all = false,
): boolean {
  if (e.flags & ViewFlag.RUBBLE || e.maxHp <= 0) return false;
  if (e.kind === 'Hero') return true;
  if (all) return true;
  if (mode === 'important' && e.kind !== 'Structure') return false;
  if (ALWAYS.has(e.type)) return true;
  if (WALLS.has(e.type)) return e.hp < e.maxHp;
  // K4: a unit shows its bar when damaged (below full HP, or hit in the last seconds) or selected.
  if (e.kind === 'Unit') {
    return selected || e.hp < e.maxHp || secondsSinceDamage <= CLIENT.hpBarRecentDamageSec;
  }
  return false;
}

/**
 * Animation LOD (§11.3) for an entity at `distM` from the camera that has waited `waitedS`
 * since its last update: 'full' every frame, 'skip' while throttled (ANIM_LOD.throttledHz),
 * 'frozen' beyond `frozenBeyondM`. `scale` shrinks the distances (Low preset).
 */
export function animLod(distM: number, waitedS: number, scale = 1): 'full' | 'skip' | 'frozen' {
  if (distM > ANIM_LOD.frozenBeyondM * scale) return 'frozen';
  if (distM <= ANIM_LOD.fullWithinM * scale) return 'full';
  return waitedS >= 1 / ANIM_LOD.throttledHz ? 'full' : 'skip';
}

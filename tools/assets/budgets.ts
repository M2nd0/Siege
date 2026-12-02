/** Asset budgets (TECH_PLAN §14.1, §14.4). These are asset limits, not gameplay values. */
export const TOTAL_BYTES_BUDGET = 25 * 1024 * 1024;
export const TEXTURE_MAX_PX = 1024;
/** Tiling textures for the Low graphics preset. */
export const TEXTURE_LOW_PX = 512;

/** Triangle budget for an asset ID (visible set: one damage stage / door state at a time). */
export function triBudget(id: string): number {
  if (id.startsWith('hero.')) return 8000;
  if (id === 'unit.troll') return 8000;
  if (id === 'unit.ram' || id === 'unit.catapult' || id === 'unit.siegeTower') return 6000;
  if (id.startsWith('unit.')) return 3000;
  if (
    /^struct\.(map_wall|map_wall_weak|map_inner_wall|map_gate|map_inner_gate|stoneWall|woodWall|gate)$/.test(
      id,
    )
  )
    return 2000;
  if (id.startsWith('castle.')) return 6000;
  if (id.startsWith('proj.')) return 300;
  if (id.startsWith('env.')) return 1500;
  return 5000;
}

/** Node name prefixes whose children are alternatives: only the largest counts towards the budget. */
export const ALTERNATIVE_PREFIXES = ['stage_', 'door_', 'portcullis_'] as const;

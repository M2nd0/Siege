import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';

export interface AsciiWindow {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Metres per character, default 1. */
  step?: number;
}

/**
 * ASCII snapshot (UNIT_CONTROL v1.2 D2): `.` free (`~` moat, `f` forest), `#` blocked, letters = units
 * (`A`/`D` moving, `a`/`d` standing; `*` = several units in one character).
 */
export function asciiMap(world: World, units: readonly UnitEntity[], w: AsciiWindow): string {
  const step = w.step ?? 1;
  const nav = world.nav;
  const cols = Math.ceil((w.x1 - w.x0) / step);
  const rows = Math.ceil((w.z1 - w.z0) / step);
  const grid: string[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: string[] = [];
    for (let c = 0; c < cols; c++) {
      const x = Math.floor(w.x0 + c * step);
      const z = Math.floor(w.z0 + r * step);
      const i = z * nav.size + x;
      const t = nav.terrain[i]!;
      row.push(nav.walkable[i] !== 1 ? '#' : t & 1 ? '~' : t & 2 ? 'f' : '.');
    }
    grid.push(row);
  }
  for (const u of units) {
    if (!u.alive) continue;
    const c = Math.floor((u.pos.x - w.x0) / step);
    const r = Math.floor((u.pos.z - w.z0) / step);
    if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
    const moving = u.move.mode !== 'idle' && u.move.mode !== 'hold' && u.move.mode !== 'arrived';
    const ch = u.side === 'ATT' ? (moving ? 'A' : 'a') : moving ? 'D' : 'd';
    const cur = grid[r]![c]!;
    grid[r]![c] =
      cur === '.' || cur === '#' || cur === '~' || cur === 'f' ? ch : cur === ch ? ch : '*';
  }
  return grid.map((row) => row.join('')).join('\n');
}

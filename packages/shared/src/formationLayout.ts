import { FORMATION } from './balance/movement';
import type { FormationPreset } from './commands';

/**
 * Slot offsets of a formation, front first. `line`: ranks of up to `cap` units across the
 * dragged line (F1, F3); `column`: 2 abreast, as many ranks as needed (F5); `box`: a square
 * block filled from the outside in (F5). Offsets are (lateral along the line, depth behind it).
 */
export function formationLayout(
  preset: FormationPreset,
  n: number,
  len: number,
  s: number,
): { lat: number; back: number; rank: number }[] {
  const out: { lat: number; back: number; rank: number }[] = [];
  if (preset === 'box') {
    const k = Math.max(1, Math.ceil(Math.sqrt(n)));
    const cells: { lat: number; back: number; ring: number; a: number }[] = [];
    const c = (k - 1) / 2;
    for (let i = 0; i < k; i++)
      for (let j = 0; j < k; j++) {
        const lat = (i - c) * s;
        const back = (j - c) * s;
        cells.push({
          lat,
          back,
          ring: Math.max(Math.abs(i - c), Math.abs(j - c)),
          a: Math.atan2(back, lat),
        });
      }
    // Outer ring first (melee), centre last (siege / support).
    cells.sort((p, q) => q.ring - p.ring || p.a - q.a);
    for (let i = 0; i < n; i++) out.push({ lat: cells[i]!.lat, back: cells[i]!.back, rank: 0 });
    return out;
  }
  let cap: number;
  let width: number;
  if (preset === 'column') {
    cap = FORMATION.columnWidth;
    width = (cap - 1) * s;
  } else {
    cap = Math.max(1, Math.floor(len / s) + 1);
    // F3: extra ranks behind, at most maxRanks; a longer group widens the line instead.
    if (Math.ceil(n / cap) > FORMATION.maxRanks) cap = Math.ceil(n / FORMATION.maxRanks);
    width = Math.max(len, (cap - 1) * s);
  }
  const ranks = Math.ceil(n / cap);
  // One rank spreads over the whole line; several ranks use the slot step of a full rank.
  const step =
    preset === 'column'
      ? s
      : ranks === 1
        ? n > 1
          ? width / (n - 1)
          : 0
        : cap > 1
          ? width / (cap - 1)
          : 0;
  for (let r = 0; r < ranks; r++) {
    const m = Math.min(cap, n - r * cap);
    for (let i = 0; i < m; i++) out.push({ lat: (i - (m - 1) / 2) * step, back: r * s, rank: r });
  }
  return out;
}

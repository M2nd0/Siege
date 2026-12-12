/** K4: selection ring radius per entity (m), from the balance collision radii. */
import { CLIENT, NAV, UNIT_STATS, type ViewEntity } from '@siege/shared';

export function ringRadius(
  e: ViewEntity,
  size: (e: ViewEntity) => { w: number; d: number },
): number {
  if (e.kind === 'Structure') {
    const s = size(e);
    return Math.max(s.w, s.d) * 0.6 + 0.4;
  }
  // K4: sized by the unit's collision radius (balance/nav.ts) plus a small margin.
  if (e.kind === 'Hero') return NAV.radius.hero + CLIENT.ringMargin;
  const stats = UNIT_STATS[e.type as keyof typeof UNIT_STATS];
  return NAV.radius[stats?.size ?? 'infantry'] + CLIENT.ringMargin;
}

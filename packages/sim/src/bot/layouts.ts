import type { BuiltStructureType, RouteId } from '@siege/shared';

/**
 * Bot DEF layouts A/B/C (TECH_PLAN §12.2) for Black Forest Castle: `{type, cell, rot}` lists,
 * each within the DEF start budget (tested). The cell is the footprint's min-x / min-z corner.
 */
export interface LayoutItem {
  type: BuiltStructureType;
  cell: { x: number; z: number };
  rot: number;
}

const it = (type: BuiltStructureType, x: number, z: number, rot = 0): LayoutItem => ({
  type,
  cell: { x, z },
  rot,
});

export const LAYOUTS: Record<'A' | 'B' | 'C', readonly LayoutItem[]> = {
  /** Simple: three arrow towers (both sides of the main gate, the weak west wall). */
  A: [it('arrowTower', 139, 117), it('arrowTower', 139, 136), it('arrowTower', 77, 126)],
  /** Gate towers + ballista, magic tower on the west wall, traps in front of the gate. */
  B: [
    it('arrowTower', 139, 117),
    it('arrowTower', 139, 136),
    it('ballista', 132, 119),
    it('magicTower', 77, 126),
    it('spikes', 160, 127),
    it('iceRune', 165, 121),
  ],
  /** B with a listening post on the tunnel line and a trapdoor behind the weak wall. */
  C: [
    it('arrowTower', 139, 117),
    it('arrowTower', 139, 136),
    it('ballista', 132, 119),
    it('magicTower', 77, 126),
    it('listeningPost', 112, 152),
    it('spikes', 160, 127),
    it('trapdoor', 76, 120),
  ],
};

/** Traps placed on the route of recent waves (Medium/Hard), in order. */
export const ROUTE_TRAPS: Record<RouteId, readonly LayoutItem[]> = {
  R1: [it('spikes', 160, 120), it('spikes', 160, 131), it('spikes', 143, 127)],
  R2: [it('spikes', 78, 110), it('spikes', 78, 144), it('iceRune', 80, 131)],
  R3: [it('spikes', 103, 131), it('spikes', 108, 135), it('iceRune', 104, 136)],
};

/** Hard: extra towers on observed routes (placed before that route's traps). */
export const ROUTE_TOWERS: Record<RouteId, readonly LayoutItem[]> = {
  R1: [it('arrowTower', 139, 122)],
  R2: [it('arrowTower', 77, 140), it('arrowTower', 77, 112)],
  R3: [it('arrowTower', 104, 144)],
};

/** Where guards gather against a route (castle-side entry point; ground). */
export const ROUTE_DEFENSE_POINT: Record<RouteId, { x: number; z: number }> = {
  R1: { x: 144, z: 128 },
  R2: { x: 80, z: 128 },
  R3: { x: 106, z: 136 },
};

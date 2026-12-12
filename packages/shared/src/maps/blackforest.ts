import type { MapDef } from './types';

/** "Black Forest Castle" (TECH_PLAN §5.2). +X = east, +Z = south. */
export const BLACKFOREST: MapDef = {
  id: 'blackforest',
  size: 256,
  castleCenter: { x: 112, z: 128 },
  hill: { center: { x: 200, z: 72 }, radius: 18, height: 10 },
  moat: { width: 6, depthY: -2 },
  outerWall: {
    rect: { x0: 72, z0: 88, x1: 152, z1: 168 },
    thickness: 2,
    height: 8,
    segmentLength: 4,
    gate: { side: 'east', from: 124, to: 132 },
    weak: { side: 'west', from: 108, to: 148 },
  },
  bastionSize: 6,
  bridge: { x0: 152, z0: 124, x1: 158, z1: 132 },
  innerWall: {
    rect: { x0: 100, z0: 116, x1: 124, z1: 140 },
    thickness: 2,
    height: 10,
    segmentLength: 4,
    gate: { side: 'east', from: 124, to: 132 },
  },
  core: { center: { x: 112, z: 128 }, radius: 2 },
  /** Tunnel exits near the core; the sim picks one per round (the exit is secret). */
  tunnelExits: [
    { x: 106, z: 134 },
    { x: 104, z: 122 },
    { x: 104, z: 134 },
    { x: 110, z: 120 },
    { x: 118, z: 120 },
    { x: 120, z: 134 },
  ],
  /** No stairs: the walls are only walls (DECISIONS 2026-12-11). The link code stays generic. */
  stairs: [],
  deployZone: { x0: 228, z0: 96, x1: 252, z1: 160 },
  attBase: { rect: { x0: 204, z0: 84, x1: 252, z1: 172 }, routeClearance: 0 },
  attForward: { rect: { x0: 176, z0: 60, x1: 204, z1: 196 }, hillMaxHeight: 4 },
  attBelt: { width: 16 },
  attackerSpawn: { x: 240, z: 128 },
  defenderSpawn: { x: 112, z: 122 },
  forest: { minDistFromCenter: 84, corridorWidth: 8 },
  routes: {
    R1: [
      { x: 232, z: 128 },
      { x: 164, z: 128 },
    ],
    R2: [
      { x: 232, z: 112 },
      { x: 196, z: 56 },
      { x: 112, z: 44 },
      { x: 52, z: 64 },
      { x: 50, z: 128 },
      { x: 62, z: 128 },
    ],
    R3: [
      { x: 236, z: 150 },
      { x: 196, z: 212 },
      { x: 140, z: 232 },
    ],
  },
  /** Tunnel from the R3 entrance; the round's exit (from `tunnelExits`) is appended. */
  tunnelPath: [
    { x: 140, z: 232 },
    { x: 124, z: 190 },
  ],
  buildZones: {
    foregate: { x0: 159, z0: 110, x1: 174, z1: 146 },
    core: { x0: 102, z0: 118, x1: 122, z1: 138 },
    coreClearance: 3.5,
    courtyardKeepMargin: 2,
  },
};

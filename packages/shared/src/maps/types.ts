import type { Vec2 } from '../math';
import type { MapStructureType } from '../entityTypes';

export type RouteId = 'R1' | 'R2' | 'R3';
export const ROUTE_IDS: readonly RouteId[] = ['R1', 'R2', 'R3'];

/** Axis-aligned rectangle in metres / cells, half-open: x ∈ [x0, x1), z ∈ [z0, z1). */
export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export type WallSideName = 'north' | 'south' | 'west' | 'east';

export interface WallRingDef {
  /** Outer bounding box of the wall ring; the wall occupies `thickness` metres inward. */
  rect: Rect;
  thickness: number;
  height: number;
  segmentLength: number;
  /** Gate on one side, replacing the segment slots it covers. */
  gate: { side: WallSideName; from: number; to: number };
}

/** Raw map definition: the data from TECH_PLAN §5.2, written as code. */
export interface MapDef {
  id: string;
  /** Map size in metres (= nav cells per side). */
  size: number;
  castleCenter: Vec2;
  hill: { center: Vec2; radius: number; height: number };
  moat: { width: number; depthY: number };
  outerWall: WallRingDef & {
    /** Weak wall segments: side and the range along it. */
    weak: { side: WallSideName; from: number; to: number };
  };
  bastionSize: number;
  bridge: Rect;
  innerWall: WallRingDef;
  core: { center: Vec2; radius: number };
  /**
   * Possible tunnel exits near the core (DECISIONS 2026-12-12). Each round the sim picks one with
   * its seeded rng; the exit is not shown on the map, so DEF cannot prepare for it.
   */
  tunnelExits: readonly Vec2[];
  stairs: readonly Vec2[];
  deployZone: Rect;
  /** Attacker camp (v1.1 §5.1): ground cells in `rect` farther than `routeClearance` m (0 = no clearance) from
   *  every route polyline and outside the hill radius. Trees are removed there. */
  attBase: { rect: Rect; routeClearance: number };
  /** Attacker forward zone (v1.1 §5.2): forest cells in `rect`, plus hill cells whose height
   *  is below `hillMaxHeight` m. */
  attForward: { rect: Rect; hillMaxHeight: number };
  /** Attacker build belt (DECISIONS 2026-12-11): forest cells within `width` m of the forest's inner edge, all around the castle. */
  attBelt: { width: number };
  attackerSpawn: Vec2;
  defenderSpawn: Vec2;
  forest: { minDistFromCenter: number; corridorWidth: number };
  routes: Record<RouteId, readonly Vec2[]>;
  tunnelPath: readonly Vec2[];
  buildZones: {
    foregate: Rect;
    core: Rect;
    coreClearance: number;
    courtyardKeepMargin: number;
  };
}

/** A structure that belongs to the map (walls, gates, core). */
export interface MapStructureDef {
  /** Stable key, e.g. `outer_west_7`, `outer_gate`, `core`. */
  key: string;
  type: MapStructureType;
  /** Bounding rectangle of the footprint (cells). */
  rect: Rect;
  /** Footprint cell indices (z * size + x). */
  cells: number[];
  /** Height in metres. */
  height: number;
  /** True if the top of this structure is wall-walk (layer 1). */
  wallWalk: boolean;
  center: Vec2;
}

/** Ground cell flags (bitmask). */
export const CellFlag = {
  MOAT: 1,
  FOREST: 2,
  BRIDGE: 4,
  STAIR: 8,
  /** Indestructible solid ground cell (bastion masonry outside the wall segments). */
  STATIC_BLOCKED: 32,
  DEPLOY: 64,
  /** Inside the outer wall ring (courtyard, keep). */
  INSIDE_OUTER: 128,
} as const;

/** Build zone bits (TECH_PLAN §5.2). Z_WALL refers to layer-1 cells, the rest to ground cells. */
export const Zone = {
  WALL: 1,
  FOREGATE: 2,
  COURTYARD: 4,
  CORE: 8,
  /** Attacker camp (v1.1 §5.1): deploy area grown, minus route corridors and the hill. */
  ATT_BASE: 16,
  /** Attacker forward zone (v1.1 §5.2): forest east of the castle and the low hill slopes. */
  ATT_FORWARD: 32,
  /** Any free forest ground cell on the map (Lumber Camp may stand anywhere in the forest). */
  FOREST: 64,
  /** Attacker build belt: the forest ring around the castle, `attBelt.width` m deep from the forest's inner edge. */
  ATT_BELT: 128,
} as const;

export interface StairDef {
  /** Ground (layer 0) cell index. */
  ground: number;
  /** Wall-walk (layer 1) cell index. */
  wall: number;
}

/** Owner of a layer-1 cell: index into `structures`, BASTION, or NONE. */
export const WALLWALK_NONE = -1;
export const WALLWALK_BASTION = -2;

export interface BuiltMap {
  def: MapDef;
  size: number;
  /** (size+1)² vertex heights, row-major by z. */
  heights: Float32Array;
  /** size² ground cell flags (`CellFlag`). */
  cellFlags: Uint8Array;
  /** size² build zone masks (`Zone`). */
  zones: Uint8Array;
  /** size² owner of the wall-walk above each cell (`WALLWALK_*` or a structure index). */
  wallWalkOwner: Int16Array;
  /** Height (m) of the wall-walk surface. */
  wallWalkHeight: number;
  structures: MapStructureDef[];
  stairs: StairDef[];
  bastions: Rect[];
}

/** Cell flags that a paint layer may replace (MAP_EDITOR_PLAN D1). Everything else is derived. */
export const TERRAIN_FLAGS = CellFlag.MOAT | CellFlag.FOREST | CellFlag.BRIDGE;

/**
 * Decoded freeform terrain layer (MAP_EDITOR_PLAN D1). When present it replaces the parametric
 * terrain: the terrain bits of every cell and the whole heightfield.
 */
export interface MapPaint {
  /** One byte per cell (size²), only `TERRAIN_FLAGS` bits are used. */
  cellFlags: Uint8Array;
  /** (size+1)² vertex heights in metres, row-major by z (same layout as BuiltMap.heights). */
  heights: Float32Array;
}

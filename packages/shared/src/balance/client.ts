/**
 * Client presentation numbers (TECH_PLAN §8.4, §11.3, §11.4). They change no gameplay, but
 * CLAUDE.md keeps every tunable number under `balance/`.
 */
export const CLIENT = {
  /** Remote entities render this far behind the newest snapshot (§8.4). */
  interpDelayMs: 100,
  /** Missing snapshots: extrapolate at most this long (§8.4). */
  maxExtrapolateMs: 150,
  /** Snapshots kept in the interpolation buffer. */
  interpBufferSize: 32,
  /** Infantry HP bars show this long after damage (§11.3). */
  hpBarRecentDamageSec: 3,
  /** Viewer-relative team colours (TECH_PLAN §4). */
  ownColor: 0x3d7bff,
  enemyColor: 0xe23b3b,
  /** Dev `fast=1`: simulation speed and PREP length (TECH_PLAN §15.4). */
  fastSpeed: 4,
  fastPrepSeconds: 5,
  /** Sim seconds of ROUND_END with `fast=1` (×4 → 6 s real, the overlay stays readable). */
  fastRoundEndSeconds: 24,
  /** Fog of war shading (§11.3): brightness of never-seen and seen-but-not-visible areas. */
  fogNeverSeenBrightness: 0.12,
  fogSeenBrightness: 0.5,
  fogSeenSaturation: 0,
} as const;

/** Commander camera (TECH_PLAN §11.4). */
export const CAMERA = {
  pitchDeg: 55,
  minHeight: 20,
  maxHeight: 120,
  startHeight: 70,
  /** Keyboard / edge pan speed at height 60 m (m/s), scales with height. */
  panSpeed: 60,
  edgePx: 10,
  /** Height change per wheel notch, as a fraction of the height. */
  zoomStep: 0.12,
  /** Q/E rotation (rad/s) and middle-mouse drag rotation (rad per px). */
  rotateSpeed: 1.6,
  dragRotatePerPx: 0.006,
  /** Camera target smoothing (1/s); jump-to targets also ease. */
  followLerp: 10,
  fovDeg: 50,
  /** Named overview view (`?shot=overview`, parallax `sync-view`). */
  overview: { x: 130, z: 132, height: 120, yawDeg: 0 },
} as const;

/** Commander UI (TECH_PLAN §11.4, P7). */
export const UI = {
  /** A mouse drag longer than this (px) is a box selection, shorter is a click. */
  boxDragPx: 6,
  /** Two presses of a group key within this time (ms) focus the camera on the group. */
  groupDoubleTapMs: 350,
  /** Click-pick radius around an entity's screen position (px) when no mesh is hit. */
  pickRadiusPx: 18,
  /** Shift+click on a buy button buys this many. */
  shiftBuyCount: 5,
  /** Announcements and error toasts stay this long (s). */
  announceSeconds: 5,
  maxAnnouncements: 5,
  toastSeconds: 2.5,
  /** Minimap size (px). */
  minimapPx: 220,
  /** Minimap redraws per second. */
  minimapHz: 5,
  /** Wall drag-line: max pieces per drag. */
  maxWallPieces: 40,
} as const;

/** Rendering (TECH_PLAN §11.3). */
export const RENDER = {
  shadowMapSize: 2048,
  /** Trees per m² of forest cells (1 per 30 m²). */
  treeDensity: 1 / 30,
  treeTypes: 3,
  maxTorchLights: 8,
  fogDensity: 0.0035,
} as const;

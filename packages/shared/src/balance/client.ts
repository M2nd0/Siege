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
  /** UNIT_CONTROL v1.2 K1: order marker colours, lifetime (ms) and the grey of a rejected / approx order. */
  orderColors: {
    move: 0x3ddc6a,
    fight: 0xe23b3b,
    attack: 0xe23b3b,
    patrol: 0xf2d34a,
    guard: 0x4a8cff,
    grey: 0x9aa0a6,
  },
  markerMs: 1200,
  /** K2: groups above this size draw one order line from the group centre. */
  orderLineGroupMin: 20,
  /** K2: height above the ground of order lines and markers (m). */
  orderLineLift: 0.35,
  /** K4: selection ring margin beyond the unit radius (m). */
  ringMargin: 0.2,
  /** K5: render time for own units / hysteresis: critically damped smoothing time (s) and snap distance (m). */
  smoothTimeS: 0.08,
  snapDistM: 3,
  /** K6: hit flash and death animation lengths (ms). */
  hitFlashMs: 80,
  deathMs: 400,
  /** K6: attack clip lasts wind-up + backswing; when no balance entry, this many seconds. */
  attackClipMinS: 0.3,
} as const;

/** Commander camera (TECH_PLAN §11.4). */
export const CAMERA = {
  pitchDeg: 55,
  minHeight: 20,
  maxHeight: 120,
  startHeight: 70,
  /** Screen-edge pan speed at height 60 m (m/s), scales with height. */
  panSpeed: 60,
  edgePx: 10,
  /** Height change per wheel notch, as a fraction of the height. */
  zoomStep: 0.12,
  /** Right-mouse drag rotation (rad per px). */
  dragRotatePerPx: 0.006,
  /** Middle-mouse drag pan (m per px per m of camera height). */
  dragPanPerPx: 0.0016,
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
  /** Map wall / gate models: sunk into the terrain (m) so the rough bottom course never floats. */
  wallSinkM: 0.1,
  /** Extra length per wall segment (m) so neighbouring segments overlap instead of leaving seams. */
  wallOverlapM: 0.08,
  /** Visual stairs ramp length as a fraction of the wall-walk height (the sim link stays as is). */
  stairsRunPerHeight: 0.8,
  /** Bridge model: height of its deck above the model base (the base sits under the moat floor) and of the deck above the ground. */
  bridgeModelDeckM: 2.36,
  bridgeDeckTopM: 0.06,
  /** Trees per m² of forest cells (1 per 30 m²). */
  treeDensity: 1 / 30,
  treeTypes: 3,
  maxTorchLights: 8,
  fogDensity: 0.0035,
} as const;

/** Graphics levels (TECH_PLAN §11.3). `shadows` off = no shadow pass at all. */
export const GFX_LEVELS = ['low', 'medium', 'high'] as const;
export type GfxLevel = (typeof GFX_LEVELS)[number];
export const GFX = {
  low: {
    shadows: false,
    shadowMapSize: 1024,
    ragdollCap: 8,
    debrisCap: 30,
    treeDensity: 0.5,
    renderScale: 0.6,
    lowTextures: true,
    antialias: false,
    particleCap: 500,
    /** Share of particle emits that are kept (0..1). */
    particleDensity: 0.4,
    /** 'all' = TECH_PLAN §11.3 rules; 'important' = heroes and structures only. */
    hpBars: 'important',
    /** Max HP bars drawn at once (each is 2 draw calls). */
    hpBarCap: 24,
    /** Fog-of-war texture upload rate (Hz); 0 = on every change. */
    fogHz: 4,
    /** Scales the animation LOD distances (ANIM_LOD). */
    animDistScale: 0.6,
  },
  medium: {
    shadows: true,
    shadowMapSize: 2048,
    ragdollCap: 40,
    debrisCap: 100,
    treeDensity: 1,
    renderScale: 1,
    lowTextures: false,
    antialias: true,
    particleCap: 3000,
    particleDensity: 1,
    hpBars: 'all',
    hpBarCap: 80,
    fogHz: 0,
    animDistScale: 1,
  },
  high: {
    shadows: true,
    shadowMapSize: 4096,
    ragdollCap: 60,
    debrisCap: 150,
    treeDensity: 1,
    renderScale: 1,
    lowTextures: false,
    antialias: true,
    particleCap: 5000,
    particleDensity: 1,
    hpBars: 'all',
    hpBarCap: 200,
    fogHz: 0,
    animDistScale: 1,
  },
} as const satisfies Record<
  GfxLevel,
  {
    shadows: boolean;
    shadowMapSize: number;
    ragdollCap: number;
    debrisCap: number;
    treeDensity: number;
    renderScale: number;
    /** Tiling world textures at 512 px instead of 1024 px. */
    lowTextures: boolean;
    antialias: boolean;
    particleCap: number;
    particleDensity: number;
    hpBars: 'all' | 'important';
    hpBarCap: number;
    fogHz: number;
    animDistScale: number;
  }
>;
export const GFX_DEFAULT: GfxLevel = 'high';

/**
 * First-start graphics probe (menu, once): the median frame time of a small synthetic scene over
 * `durationMs` picks the preset. Frames above `lowAboveMs` → low, above `mediumAboveMs` → medium.
 * Thresholds are untested on real low-end hardware (PROGRESS.md "Needs measurement").
 */
export const GFX_PROBE = {
  durationMs: 2000,
  /** Frames ignored at the start (shader compile, first layout). */
  warmupFrames: 8,
  minFrames: 3,
  lowAboveMs: 24,
  mediumAboveMs: 18.5,
  /** Synthetic scene: meshes drawn and canvas size. */
  meshes: 160,
  width: 1280,
  height: 720,
} as const;

/** Animation LOD (TECH_PLAN §11.3): full rate near the camera, throttled beyond, frozen far. */
export const ANIM_LOD = {
  fullWithinM: 60,
  throttledHz: 15,
  frozenBeyondM: 150,
} as const;

/** Battle feel: physics, ragdolls, fracture, stagger (TECH_PLAN §11.8). */
export const PHYSICS = {
  stepHz: 60,
  /** Max physics steps per rendered frame (spiral-of-death guard). */
  maxStepsPerFrame: 4,
  gravity: -18,
  /** Ground collider sampling (m per vertex). */
  groundStep: 2,
  /** Ragdoll lifecycle (s): sleeps, starts sinking, removed. */
  ragdollSleepAfter: 3,
  ragdollSinkAfter: 10,
  ragdollRemoveAfter: 12.5,
  ragdollSinkSpeed: 0.5,
  /** Death impulse (sim m/s units) is scaled by this and capped (m/s). */
  impulseScale: 1.2,
  impulseMax: 14,
  /** Hit stagger (s, rad) and knockback stumble. */
  staggerSeconds: 0.25,
  staggerAngle: 0.35,
  staggerCooldown: 0.2,
  knockbackSeconds: 0.7,
  knockbackAngle: 0.7,
  /** Wall fracture. */
  chunksPerStage: [3, 5],
  chunksOnCollapse: [8, 14],
  chunkSleepAfter: 4,
  chunkRemoveAfter: 20,
  chunkCap: 150,
  chunkSize: [0.35, 0.8],
} as const;

/** Hero mode, first person (TECH_PLAN §8.4, §11.5, §11.6). */
export const HERO_VIEW = {
  /** Commander → eye camera blend (s). */
  blendSeconds: 0.4,
  /** Field of view (deg); the archer narrows it while aiming (RMB). */
  fovDeg: 80,
  archerAimFovDeg: 35,
  /** Camera far plane and fog distance (m). */
  viewDistance: 70,
  /** Mouse sensitivity (rad per px), the settings default. */
  sensitivity: 0.0022,
  /** Input batches are sent at most this often (ms; limit 25/s) and carry at most 6 frames. */
  sendIntervalMs: 45,
  maxFramesPerRender: 12,
  /** Prediction: a correction above this snaps (m), below it smooths over `smoothSeconds`. */
  snapDistance: 2,
  smoothSeconds: 0.1,
  /** Wheel: mouse travel (px) from the centre before an option is picked. */
  wheelDeadzonePx: 40,
  /** Floating damage numbers and the kill feed (s). */
  damageNumberSeconds: 0.9,
  killFeedSeconds: 6,
  killFeedMax: 5,
  /** Local VFX lifetime (s). */
  fxSeconds: 0.35,
} as const;

/** Hero attack intervals used for the instant local swing / muzzle effect (s). */
export const HERO_LOCAL_FX = {
  /** Cast lock after a local ability effect, so one press shows one effect (s). */
  castLock: 0.3,
  /** Aim ray: step and maximum range (m). */
  aimStep: 1,
  aimRange: 80,
} as const;

/**
 * Online play (TECH_PLAN §8, §9, §5.12). Send rates are deliberately low to stay inside the
 * Workers Free plan request budget (every incoming WebSocket message counts as a request share).
 */
export const NET = {
  /** Hero mode: one message with the input frames and the snapshot ack (ms). */
  heroSendMs: 50,
  /** Commander mode: ack only (ms). */
  commanderAckMs: 200,
  /** Ping for the Tab scoreboard (ms). */
  pingMs: 2000,
  /** Incoming messages per second, per message type (§8.2). */
  rateLimits: { cmd: 20, heroInput: 25, ping: 2, ack: 20 },
  /** Disconnect when a type stays above this multiple of its limit ... */
  kickFactor: 3,
  /** ... for this long (s). */
  kickSeconds: 5,
  /** Commands waiting for the next tick, per player. */
  maxQueuedCommands: 64,
  /** Input frames per message (§7.1). */
  maxHeroInputsPerMessage: 6,
  /** Grace period before a disconnected player loses the match (§5.12). */
  disconnectGraceSeconds: 30,
  /** Sockets are closed and the tick loop stopped this long after MATCH_END. */
  closeAfterMatchEndSeconds: 10,
  /** ... or this long after the last human left. */
  closeAfterEmptySeconds: 60,
  /** A bot match waits this long for its human to connect. */
  botMatchConnectSeconds: 60,
  /** A private room expires this long after creation if nobody joins (§9.3). */
  roomExpirySeconds: 15 * 60,
  /** Log a warning when the average tick time over `tickWindow` ticks exceeds this (ms, §9.2). */
  tickWarnMs: 15,
  tickWindow: 100,
  /** Client reconnect delays (ms); the last one repeats until the grace period is over. */
  reconnectDelaysMs: [250, 500, 1000, 2000],
  /** Client gives up reconnecting after this long (s). */
  reconnectGiveUpSeconds: 35,
  /** Room code alphabet: A–Z without O and I, plus 2–9 (§9.1). */
  roomCodeChars: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  roomCodeLength: 6,
} as const;

/** Tutorial match (TECH_PLAN §12.4). */
export const TUTORIAL = {
  /** Bot core HP in round 1. */
  botCoreHp: 2500,
  /** Long PREP (s) so the player is never rushed; the sim also pauses at steps. */
  prepSeconds: 300,
  /** Shortened battle of round 2 (s). */
  defendSeconds: 90,
  /** XP for completing the tutorial once (server `complete_tutorial`). */
  xp: 200,
} as const;

/** Rematch window after a private/bot match ends (§11.1). */
export const REMATCH = { windowSeconds: 20 } as const;

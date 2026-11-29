import { HERO, HeroButton, type HeroInput, type Layer, type Side } from '@siege/shared';

/**
 * Kinematic hero controller (TECH_PLAN §7.1), shared by the server and client prediction.
 * A vertical capsule (radius 0.4 m, height 1.8 m) on the heightfield and the wall-walk, colliding
 * with axis-aligned boxes built from blocking structure footprints and heights. Stairs, ladders
 * and siege-tower ramps are nav links traversed by walking into them. Pure: everything it reads
 * comes through `HeroEnv`, and its timers run on the body's own input time, so replaying the same
 * inputs from the same body state gives the same result.
 */

/** A blocking box (structure footprint × height). */
export interface CollisionBox {
  /** Structure id, 0 = static masonry. */
  id: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Bottom and top heights (m). */
  y0: number;
  y1: number;
}

/** An enemy unit or hero blocking the capsule (vertical cylinder). */
export interface CollisionCircle {
  id: number;
  x: number;
  z: number;
  r: number;
  /** Bottom and top heights (m). */
  y0: number;
  y1: number;
}

/** A layer change the hero can walk into (stairs) or climb (ladder, ramp). */
export interface HeroLink {
  id: number;
  kind: 'stairs' | 'ladder' | 'ramp';
  attOnly: boolean;
  /** Start and end points (cell centres at their surface height). */
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  toLayer: Layer;
}

/** What the controller can read about the world. */
export interface HeroEnv {
  size: number;
  wallWalkHeight: number;
  terrainHeight(x: number, z: number): number;
  /** The wall-walk exists above this ground cell. */
  wallWalkAt(x: number, z: number): boolean;
  /** Boxes overlapping the rectangle that block a hero of `side`. */
  boxes(x0: number, z0: number, x1: number, z1: number, side: Side): CollisionBox[];
  /** Enemy units and heroes (of the side opposing `side`) within `r` of (x, z). */
  blockers(x: number, z: number, r: number, side: Side): CollisionCircle[];
  /** Links starting at the cell under (x, z) on `layer`. */
  linksAt(x: number, z: number, layer: Layer): HeroLink[];
  /** Terrain speed multiplier (moat ×0.4, forest ×0.75) on the ground layer. */
  speedMult(x: number, z: number): number;
}

export interface HeroClimb {
  linkId: number;
  kind: HeroLink['kind'];
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  toLayer: Layer;
  /** Progress 0..1 and total length (m). */
  t: number;
  length: number;
}

/** Controller state of one hero. */
export interface HeroBody {
  x: number;
  y: number;
  z: number;
  vy: number;
  /** Horizontal velocity of the last step (m/s). */
  vx: number;
  vz: number;
  layer: Layer;
  grounded: boolean;
  yaw: number;
  pitch: number;
  /** Input time (s): advances by every processed input. Dodge timers use it. */
  time: number;
  dodgeUntil: number;
  dodgeReadyAt: number;
  dodgeDirX: number;
  dodgeDirZ: number;
  climb: HeroClimb | null;
  /** Buttons of the previous input (edge detection). */
  prevButtons: number;
}

/** Per-step parameters from the owner (class stats and statuses). */
export interface HeroStepParams {
  side: Side;
  speed: number;
  sprintSpeed: number;
  /** Status / RMB speed multiplier (slow, buff, block, aim). */
  speedMult: number;
  canSprint: boolean;
  /** Stunned or channelling: no own movement, jump or dodge. */
  frozen: boolean;
  /** Forced horizontal velocity (Knight Charge, knockback), replaces input movement. */
  forcedVel: { x: number; z: number } | null;
  /** Ignore enemy units and heroes as obstacles (Knight Charge ploughs through). */
  passUnits?: boolean;
}

/** What happened in one step. */
export interface HeroStepResult {
  dodged: boolean;
  jumped: boolean;
  sprinting: boolean;
  /** Ids of structure boxes the capsule was pushed out of. */
  hitBoxes: number[];
  linkStarted: HeroLink | null;
  linkFinished: boolean;
}

export function newHeroBody(x: number, y: number, z: number, yaw = 0): HeroBody {
  return {
    x,
    y,
    z,
    vy: 0,
    vx: 0,
    vz: 0,
    layer: 0,
    grounded: true,
    yaw,
    pitch: 0,
    time: 0,
    dodgeUntil: -1,
    dodgeReadyAt: 0,
    dodgeDirX: 0,
    dodgeDirZ: 1,
    climb: null,
    prevButtons: 0,
  };
}

export function cloneHeroBody(b: HeroBody): HeroBody {
  return {
    ...b,
    climb: b.climb ? { ...b.climb, from: { ...b.climb.from }, to: { ...b.climb.to } } : null,
  };
}

const finite = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Clamps a raw (network) input to valid ranges. */
export function sanitizeInput(i: HeroInput): HeroInput {
  let mx = Math.max(-1, Math.min(1, finite(i.moveX)));
  let mz = Math.max(-1, Math.min(1, finite(i.moveZ)));
  const l = Math.hypot(mx, mz);
  if (l > 1) {
    mx /= l;
    mz /= l;
  }
  return {
    seq: Math.floor(finite(i.seq)),
    dt: HERO.inputDt,
    moveX: mx,
    moveZ: mz,
    yaw: finite(i.yaw) % (Math.PI * 2),
    pitch: Math.max(-1.55, Math.min(1.55, finite(i.pitch))),
    buttons: Math.floor(finite(i.buttons)) & 0xff,
  };
}

/** Forward and right unit vectors for a yaw (0 = +Z; right = forward × up). */
export function yawBasis(yaw: number): { fx: number; fz: number; rx: number; rz: number } {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  return { fx, fz, rx: -fz, rz: fx };
}

/** World-space wish direction (length ≤ 1) of an input. */
export function wishDir(inp: HeroInput): { x: number; z: number } {
  const b = yawBasis(inp.yaw);
  return { x: b.fx * inp.moveZ + b.rx * inp.moveX, z: b.fz * inp.moveZ + b.rz * inp.moveX };
}

/** Surface height under (x, z) for feet at `feetY`: terrain, wall-walk or a box top. */
export function floorHeight(env: HeroEnv, side: Side, x: number, z: number, feetY: number): number {
  let h = env.terrainHeight(x, z);
  const ww = env.wallWalkHeight;
  if (env.wallWalkAt(x, z) && feetY >= ww - HERO.stepUp && ww > h) h = ww;
  for (const b of env.boxes(x, z, x, z, side)) {
    if (x < b.x0 || x >= b.x1 || z < b.z0 || z >= b.z1) continue;
    if (feetY >= b.y1 - HERO.stepUp && b.y1 > h) h = b.y1;
  }
  return h;
}

/** Pushes the capsule out of blocking boxes (slide). Returns the box ids it touched. */
function resolveBoxes(
  env: HeroEnv,
  body: HeroBody,
  side: Side,
  out: number[],
  passUnits = false,
): void {
  const r = HERO.radius;
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const b of env.boxes(body.x - r, body.z - r, body.x + r, body.z + r, side)) {
      // Vertical overlap: the box blocks unless the feet are on (or above) its top.
      if (body.y >= b.y1 - HERO.stepUp || body.y + HERO.height <= b.y0) continue;
      const cx = Math.max(b.x0, Math.min(b.x1, body.x));
      const cz = Math.max(b.z0, Math.min(b.z1, body.z));
      let dx = body.x - cx;
      let dz = body.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        dx /= d;
        dz /= d;
        body.x = cx + dx * r;
        body.z = cz + dz * r;
      } else {
        // Centre inside the box: leave by the nearest face.
        const l = body.x - b.x0;
        const rr = b.x1 - body.x;
        const t = body.z - b.z0;
        const bt = b.z1 - body.z;
        const m = Math.min(l, rr, t, bt);
        if (m === l) body.x = b.x0 - r;
        else if (m === rr) body.x = b.x1 + r;
        else if (m === t) body.z = b.z0 - r;
        else body.z = b.z1 + r;
      }
      if (!out.includes(b.id)) out.push(b.id);
      moved = true;
    }
    // Enemy units and heroes: the capsule slides around them, it never pushes them.
    for (const c of passUnits ? [] : env.blockers(body.x, body.z, r + 2.5, side)) {
      if (body.y >= c.y1 - HERO.stepUp || body.y + HERO.height <= c.y0) continue;
      let dx = body.x - c.x;
      let dz = body.z - c.z;
      const minD = r + c.r;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD) continue;
      let d = Math.sqrt(d2);
      if (d < 1e-6) {
        // Exactly on top: leave backwards along the facing.
        dx = -Math.sin(body.yaw);
        dz = -Math.cos(body.yaw);
        d = 1;
      }
      body.x = c.x + (dx / d) * minD;
      body.z = c.z + (dz / d) * minD;
      moved = true;
    }
    if (!moved) break;
  }
  const max = env.size - r;
  body.x = Math.max(r, Math.min(max, body.x));
  body.z = Math.max(r, Math.min(max, body.z));
}

/**
 * Moves the body by (dx, dz) with box and enemy collision, without advancing input time or
 * reading input (server-side knockback). Landing on a higher floor snaps up; walking off an
 * edge is left to gravity in the next input frame.
 */
export function displaceHeroBody(
  env: HeroEnv,
  body: HeroBody,
  side: Side,
  dx: number,
  dz: number,
): number[] {
  const hit: number[] = [];
  body.x += dx;
  body.z += dz;
  resolveBoxes(env, body, side, hit);
  const floor = floorHeight(env, side, body.x, body.z, body.y);
  if (floor > body.y || (body.grounded && body.y - floor <= HERO.stepDown)) body.y = floor;
  else body.grounded = false;
  body.layer = layerAt(env, body);
  return hit;
}

function layerAt(env: HeroEnv, body: HeroBody): Layer {
  return env.wallWalkAt(body.x, body.z) && body.y >= env.wallWalkHeight - 1 ? 1 : 0;
}

function tryStartLink(
  env: HeroEnv,
  body: HeroBody,
  side: Side,
  inp: HeroInput,
  dir: { x: number; z: number },
): HeroLink | null {
  const dl = Math.hypot(dir.x, dir.z);
  if (dl < 1e-6) return null;
  for (const l of env.linksAt(body.x, body.z, body.layer)) {
    if (l.attOnly && side !== 'ATT') continue;
    // Ladders are climbed by walking into them while holding W (TECH_PLAN §7.1).
    if (l.kind === 'ladder' && inp.moveZ <= 0) continue;
    if (Math.hypot(body.x - l.from.x, body.z - l.from.z) > HERO.linkTriggerRadius) continue;
    const lx = l.to.x - l.from.x;
    const lz = l.to.z - l.from.z;
    const ll = Math.hypot(lx, lz);
    if (ll < 1e-6) continue;
    if ((dir.x * lx + dir.z * lz) / (dl * ll) < HERO.linkTriggerCos) continue;
    body.climb = {
      linkId: l.id,
      kind: l.kind,
      from: { x: body.x, y: body.y, z: body.z },
      to: { ...l.to },
      toLayer: l.toLayer,
      t: 0,
      length: Math.max(0.1, Math.hypot(l.to.x - body.x, l.to.y - body.y, l.to.z - body.z)),
    };
    body.vy = 0;
    return l;
  }
  return null;
}

/**
 * Advances a hero by one input frame (dt = 1/60 s). Order: look → link traversal → dodge /
 * sprint / walk velocity → jump → horizontal move with box collision → gravity and floor →
 * layer → link start.
 */
export function stepHeroBody(
  env: HeroEnv,
  body: HeroBody,
  rawInput: HeroInput,
  p: HeroStepParams,
): HeroStepResult {
  const inp = sanitizeInput(rawInput);
  const dt = HERO.inputDt;
  const res: HeroStepResult = {
    dodged: false,
    jumped: false,
    sprinting: false,
    hitBoxes: [],
    linkStarted: null,
    linkFinished: false,
  };
  const pressed = inp.buttons & ~body.prevButtons;
  body.prevButtons = inp.buttons;
  body.time += dt;
  body.yaw = inp.yaw;
  body.pitch = inp.pitch;

  // Link traversal: stairs and ramps at walk speed, ladders while W is held.
  const c = body.climb;
  if (c) {
    const speed = c.kind === 'ladder' ? HERO.ladderClimbSpeed : p.speed * p.speedMult;
    const advance = c.kind === 'ladder' && inp.moveZ <= 0 ? 0 : p.frozen ? 0 : speed * dt;
    c.t = Math.min(1, c.t + advance / c.length);
    body.x = c.from.x + (c.to.x - c.from.x) * c.t;
    body.y = c.from.y + (c.to.y - c.from.y) * c.t;
    body.z = c.from.z + (c.to.z - c.from.z) * c.t;
    body.vx = 0;
    body.vz = 0;
    body.vy = 0;
    if (c.t >= 1) {
      body.climb = null;
      body.layer = c.toLayer;
      body.grounded = true;
      res.linkFinished = true;
    }
    return res;
  }

  const dir = wishDir(inp);
  let vx = 0;
  let vz = 0;
  if (p.forcedVel) {
    vx = p.forcedVel.x;
    vz = p.forcedVel.z;
  } else if (!p.frozen) {
    if (pressed & HeroButton.DODGE && body.grounded && body.time >= body.dodgeReadyAt) {
      const dl = Math.hypot(dir.x, dir.z);
      const b = yawBasis(inp.yaw);
      body.dodgeDirX = dl > 1e-6 ? dir.x / dl : b.fx;
      body.dodgeDirZ = dl > 1e-6 ? dir.z / dl : b.fz;
      body.dodgeUntil = body.time + HERO.dodgeSeconds;
      body.dodgeReadyAt = body.time + HERO.dodgeCooldown;
      res.dodged = true;
    }
    if (body.time <= body.dodgeUntil) {
      const s = HERO.dodgeDistance / HERO.dodgeSeconds;
      vx = body.dodgeDirX * s;
      vz = body.dodgeDirZ * s;
    } else {
      const moving = Math.hypot(dir.x, dir.z) > 1e-3;
      res.sprinting = moving && p.canSprint && (inp.buttons & HeroButton.SPRINT) !== 0;
      const base = res.sprinting ? p.sprintSpeed : p.speed;
      const terrain = body.layer === 0 && body.grounded ? env.speedMult(body.x, body.z) : 1;
      const s = base * p.speedMult * terrain;
      vx = dir.x * s;
      vz = dir.z * s;
    }
    if (inp.buttons & HeroButton.JUMP && body.grounded) {
      body.vy = HERO.jumpVelocity;
      body.grounded = false;
      res.jumped = true;
    }
  }

  const y0 = body.y;
  body.x += vx * dt;
  body.z += vz * dt;
  resolveBoxes(env, body, p.side, res.hitBoxes, p.passUnits === true);
  body.vx = vx;
  body.vz = vz;

  // Gravity and floor.
  body.vy -= HERO.gravity * dt;
  body.y += body.vy * dt;
  const floor = floorHeight(env, p.side, body.x, body.z, Math.max(y0, body.y));
  if (body.y <= floor) {
    body.y = floor;
    body.vy = 0;
    body.grounded = true;
  } else if (body.vy <= 0 && y0 - floor <= HERO.stepDown && body.grounded) {
    // Walking down a slope or a small step: stay on the ground.
    body.y = floor;
    body.vy = 0;
  } else {
    body.grounded = false;
  }
  body.layer = layerAt(env, body);

  if (body.grounded && !p.frozen && !p.forcedVel) {
    res.linkStarted = tryStartLink(env, body, p.side, inp, dir);
  }
  return res;
}

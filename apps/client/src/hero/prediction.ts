/**
 * Client-side prediction of the own hero (TECH_PLAN §8.4): the shared hero controller runs on
 * every local input frame; each snapshot resets the body to the server state and replays the
 * inputs the server has not acknowledged yet. A correction above `snapDistance` snaps, a
 * smaller one is smoothed over `smoothSeconds`.
 */
import {
  HERO,
  HERO_CLASS_STATS,
  HERO_VIEW,
  HeroButton,
  type HeroClass,
  type HeroInput,
  type Side,
} from '@siege/shared';
import {
  cloneHeroBody,
  floorHeight,
  newHeroBody,
  stepHeroBody,
  type HeroBody,
  type HeroEnv,
  type HeroStepParams,
} from '@siege/sim';

/** Authoritative own-hero state from a snapshot entity. */
export interface ServerHeroState {
  x: number;
  y: number;
  z: number;
  vy: number;
  layer: 0 | 1;
  /** Stunned (flag): no own movement. */
  stunned: boolean;
}

interface Pending {
  input: HeroInput;
  /** Buttons of the frame before this one (edge detection when replaying). */
  prevButtons: number;
}

/** Controller parameters of a class from the buttons (statuses are unknown to the client). */
export function predictParams(
  heroClass: HeroClass,
  side: Side,
  buttons: number,
  stunned: boolean,
): HeroStepParams {
  const st = HERO_CLASS_STATS[heroClass];
  const rmb = (buttons & HeroButton.RMB) !== 0;
  return {
    side,
    speed: st.speed,
    sprintSpeed: st.sprintSpeed,
    speedMult: rmb ? st.rmbMoveMult : 1,
    canSprint: !rmb,
    frozen: stunned,
    forcedVel: null,
  };
}

export class HeroPredictor {
  body: HeroBody;
  private pending: Pending[] = [];
  private offset0 = { x: 0, y: 0, z: 0 };
  private age = 0;
  stunned = false;

  constructor(
    private readonly env: HeroEnv,
    private readonly heroClass: HeroClass,
    private readonly side: Side,
    start: { x: number; y: number; z: number; yaw: number },
  ) {
    this.body = newHeroBody(start.x, start.y, start.z, start.yaw);
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  /** Applies one local input frame and remembers it until the server acknowledges it. */
  apply(input: HeroInput): void {
    const prev = this.body.prevButtons;
    stepHeroBody(
      this.env,
      this.body,
      input,
      predictParams(this.heroClass, this.side, input.buttons, this.stunned),
    );
    this.pending.push({ input, prevButtons: prev });
    // The server drops queued frames beyond a few; never keep an unbounded replay list.
    if (this.pending.length > 120) this.pending.shift();
  }

  /**
   * Resets to the server state at input `ack` and replays the later inputs. Returns the size of
   * the correction (m) between the old and the new predicted position.
   */
  reconcile(server: ServerHeroState, ack: number): number {
    const old = this.body;
    const shown = this.display();
    this.pending = this.pending.filter((p) => p.input.seq > ack);
    const b = cloneHeroBody(old);
    b.x = server.x;
    b.y = server.y;
    b.z = server.z;
    b.vy = server.vy;
    b.layer = server.layer;
    b.climb = null;
    b.vx = 0;
    b.vz = 0;
    const floor = floorHeight(this.env, this.side, b.x, b.z, b.y);
    b.grounded = b.y - floor < 0.05 && b.vy <= 0.01;
    // Timers run on input time: rewind to the acknowledged frame, then replay.
    b.time = old.time - this.pending.length * HERO.inputDt;
    if (this.pending.length > 0) b.prevButtons = this.pending[0]!.prevButtons;
    this.body = b;
    this.stunned = server.stunned;
    for (const p of this.pending) {
      stepHeroBody(
        this.env,
        b,
        p.input,
        predictParams(this.heroClass, this.side, p.input.buttons, server.stunned),
      );
    }
    const dx = shown.x - b.x;
    const dy = shown.y - b.y;
    const dz = shown.z - b.z;
    const err = Math.hypot(dx, dy, dz);
    this.age = 0;
    if (err > HERO_VIEW.snapDistance) this.offset0 = { x: 0, y: 0, z: 0 };
    else this.offset0 = { x: dx, y: dy, z: dz };
    return err;
  }

  /** Decays the smoothing offset. */
  update(dt: number): void {
    this.age += dt;
  }

  private fade(): number {
    return Math.max(0, 1 - this.age / HERO_VIEW.smoothSeconds);
  }

  /** Predicted position plus the remaining correction offset. */
  display(): { x: number; y: number; z: number } {
    const k = this.fade();
    return {
      x: this.body.x + this.offset0.x * k,
      y: this.body.y + this.offset0.y * k,
      z: this.body.z + this.offset0.z * k,
    };
  }
}

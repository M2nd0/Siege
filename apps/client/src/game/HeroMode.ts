/**
 * Hero mode on the client (TECH_PLAN §11.5, §11.6, §8.4): enter / exit flow, pointer lock,
 * first-person input sampled at 60 Hz with prediction and reconciliation, local effects, the
 * command / purchase wheels and the data of the hero HUD (floating damage numbers).
 */
import { getSensitivity } from '../settings/prefs';
import { keyOf, matches } from '../settings/keys';
import {
  HERO,
  HERO_ABILITIES,
  HERO_LOCAL_FX,
  HERO_VIEW,
  HeroButton,
  ViewFlag,
  sampleHeight,
  type BuiltMap,
  type Command,
  type CommandResult,
  type HeroClass,
  type HeroInput,
  type WheelOption,
} from '@siege/shared';
import type { SimEvent } from '@siege/sim';
import { Vector3 } from 'three';
import { createClientHeroEnv, type ClientHeroEnv } from '../hero/clientEnv';
import { HeroPredictor } from '../hero/prediction';
import type { CamState } from '../camera/commanderCamera';
import type { GameRenderer } from '../render/GameRenderer';
import { ABILITY_FX, type ViewModel } from '../render/heroView';
import { wheelOptions, wheelPick, type WheelKind } from '../ui/heroNames';
import type { Commander } from './Commander';
import { reasonText } from './Commander';
import type { MatchState } from './MatchState';

export interface DamageNumber {
  id: number;
  text: string;
  x: number;
  y: number;
  z: number;
  at: number;
  /** Damage taken by the own hero (red) rather than dealt (white). */
  taken: boolean;
}

export interface WheelState {
  kind: WheelKind;
  /** Accumulated pointer offset from the centre (px). */
  dx: number;
  dy: number;
  options: WheelOption[];
  /** Index under the pointer, null = none yet. */
  picked: number | null;
}

/** Melee / bolt repeat interval of the local effect per class (s). */
const ATTACK_INTERVAL: Record<HeroClass, number> = {
  knight: HERO_ABILITIES.knight.sword.interval,
  archer: HERO_ABILITIES.archer.bow.recovery,
  mage: HERO_ABILITIES.mage.bolt.interval,
  thief: HERO_ABILITIES.thief.dagger.interval,
};

const SLOT_INDEX = { Q: 0, E: 1, R: 2 } as const;

export class HeroMode {
  /** Server-confirmed hero mode (the player steers the hero). */
  active = false;
  /** 0 = commander camera, 1 = the hero's eye (blends over `HERO_VIEW.blendSeconds`). */
  blend = 0;
  yaw = 0;
  pitch = 0;
  wheel: WheelState | null = null;
  damageNumbers: DamageNumber[] = [];
  /** Last wheel choice and its result (e2e, UI feedback). */
  lastWheel: { option: WheelOption; ok: boolean; reason?: string } | null = null;
  /** Bumped on every UI-visible change. */
  version = 0;
  sensitivity: number = HERO_VIEW.sensitivity;
  /** Tutorial hook: an ability key was cast. */
  onCast: ((key: 'Q' | 'E' | 'R') => void) | null = null;

  private predictor: HeroPredictor | null = null;
  private henv: ClientHeroEnv;
  private heroClass: HeroClass | null = null;
  private viewModel: ViewModel | null = null;
  private seq = 0;
  private acc = 0;
  private sendBuf: HeroInput[] = [];
  private lastSend = 0;
  private held = new Set<string>();
  private mouse = { l: false, r: false };
  private shiftAt = -1;
  private dodgeQueued = false;
  private seenSnap = -1;
  private snapAt = 0;
  private nextAttack = 0;
  private castLock: Record<'Q' | 'E' | 'R', number> = { Q: 0, E: 0, R: 0 };
  private lmbWasDown = false;
  private fov: number = HERO_VIEW.fovDeg;
  private lockedOnce = false;
  private nextDmg = 1;
  private readonly off: (() => void)[] = [];

  constructor(
    private readonly el: HTMLElement,
    private readonly r: GameRenderer,
    private readonly state: MatchState,
    private readonly map: BuiltMap,
    private readonly send: (c: Command) => Promise<CommandResult>,
    private readonly sendInputs: (i: HeroInput[]) => void,
    private readonly commander: Commander,
  ) {
    this.henv = createClientHeroEnv(map);
    this.sensitivity = getSensitivity();
    const on = <K extends keyof WindowEventMap>(
      t: Window | HTMLElement | Document,
      type: K | string,
      fn: (ev: never) => void,
    ): void => {
      t.addEventListener(type, fn as EventListener);
      this.off.push(() => t.removeEventListener(type, fn as EventListener));
    };
    on(window, 'keydown', (ev: KeyboardEvent) => this.onKeyDown(ev));
    on(window, 'keyup', (ev: KeyboardEvent) => this.onKeyUp(ev));
    on(window, 'blur', () => this.held.clear());
    on(window, 'mousemove', (ev: MouseEvent) => this.onMove(ev));
    on(el, 'mousedown', (ev: MouseEvent) => this.onMouse(ev, true));
    on(window, 'mouseup', (ev: MouseEvent) => this.onMouse(ev, false));
    on(document, 'pointerlockchange', () => this.onLockChange());
  }

  private bump(): void {
    this.version++;
  }

  get locked(): boolean {
    return document.pointerLockElement === this.el.querySelector('canvas');
  }

  /** The camera should use the hero pose (blending in, active or blending out). */
  get cameraActive(): boolean {
    return this.blend > 0;
  }

  private ownId(): number {
    return this.state.hud?.ownHero?.id ?? 0;
  }

  // ------------------------------------------------------------------ enter / exit (§11.5)

  private lock(): void {
    const c = this.el.querySelector('canvas');
    if (!c || document.pointerLockElement === c) return;
    try {
      const p = c.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => undefined);
    } catch {
      /* pointer lock may be unavailable (headless); the hero is steered without it */
    }
  }

  /** F: enter, start the exit bar, or cancel it. */
  toggle(): void {
    const h = this.state.hud;
    const ho = h?.ownHero;
    if (!h || !ho) return;
    if (!ho.heroMode) {
      if (!ho.alive) return this.commander.toast(reasonText('dead'));
      if (ho.toggleIn > 0)
        return this.commander.toast(`${reasonText('cooldown')} (${Math.ceil(ho.toggleIn)} s)`);
      this.lock();
      void this.commander.cmd({ t: 'heroMode', on: true }).then((res) => {
        if (!res.ok && !this.active) document.exitPointerLock?.();
      });
    } else if (ho.exitIn > 0) {
      void this.commander.cmd({ t: 'heroMode', on: true }); // cancels the exit bar
    } else {
      void this.commander.cmd({ t: 'heroMode', on: false });
    }
  }

  private enter(): void {
    const own = this.state.ownHero();
    const ho = this.state.hud?.ownHero;
    if (!own || !ho) return;
    this.active = true;
    this.heroClass = ho.heroClass;
    this.yaw = own.yaw;
    this.pitch = 0;
    this.henv.refresh(this.state.latest.values(), this.state.side);
    this.predictor = new HeroPredictor(this.henv.env, ho.heroClass, this.state.side, {
      x: own.x,
      y: own.y,
      z: own.z,
      yaw: own.yaw,
    });
    this.seq = ho.ack;
    this.acc = 0;
    this.sendBuf = [];
    this.lockedOnce = this.locked;
    this.commander.suspended = true;
    this.r.entities.hidden.add(own.id);
    this.viewModel = this.r.setViewModel(ho.heroClass);
    this.el.classList.add('hero-active');
    this.bump();
  }

  private leave(): void {
    this.active = false;
    this.predictor = null;
    this.commander.suspended = false;
    this.r.entities.hidden.clear();
    this.r.setViewModel(null);
    this.viewModel = null;
    this.wheel = null;
    this.held.clear();
    this.mouse = { l: false, r: false };
    this.el.classList.remove('hero-active');
    if (this.locked) document.exitPointerLock?.();
    this.bump();
  }

  // ------------------------------------------------------------------ input

  private onKeyDown(ev: KeyboardEvent): void {
    const t = ev.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
    if (
      ev.code === keyOf('toggleHero') &&
      !ev.repeat &&
      !this.commander.menuOpen &&
      this.state.hud
    ) {
      this.toggle();
      return;
    }
    if (!this.active || this.commander.menuOpen) return;
    if (ev.code === keyOf('heroJump') || ev.code === keyOf('scoreboard')) ev.preventDefault();
    if (ev.repeat) return;
    if (matches('heroSprint', ev.code)) this.shiftAt = performance.now();
    if (ev.code === keyOf('wheelCommand') || ev.code === keyOf('wheelPurchase'))
      this.openWheel(ev.code === keyOf('wheelCommand') ? 'command' : 'purchase');
    this.held.add(ev.code);
  }

  private onKeyUp(ev: KeyboardEvent): void {
    this.held.delete(ev.code);
    if (matches('heroSprint', ev.code) && this.shiftAt >= 0) {
      if (performance.now() - this.shiftAt < HERO.dodgeTapMs) this.dodgeQueued = true;
      this.shiftAt = -1;
    }
    if (this.wheel && (ev.code === keyOf('wheelCommand') || ev.code === keyOf('wheelPurchase')))
      this.closeWheel(true);
  }

  private onMove(ev: MouseEvent): void {
    if (!this.active || this.commander.menuOpen) return;
    if (this.wheel) {
      const w = this.wheel;
      w.dx = Math.max(-150, Math.min(150, w.dx + ev.movementX));
      w.dy = Math.max(-150, Math.min(150, w.dy + ev.movementY));
      w.picked = wheelPick(w.options.length, w.dx, w.dy, HERO_VIEW.wheelDeadzonePx);
      this.bump();
      return;
    }
    this.yaw -= ev.movementX * this.sensitivity;
    this.pitch = Math.max(-1.4, Math.min(1.4, this.pitch - ev.movementY * this.sensitivity));
  }

  private onMouse(ev: MouseEvent, down: boolean): void {
    if (!this.active || this.commander.menuOpen) return;
    if (down && !this.locked) this.lock();
    if (ev.button === 0) this.mouse.l = down;
    else if (ev.button === 2) this.mouse.r = down;
  }

  private onLockChange(): void {
    if (this.locked) {
      this.lockedOnce = true;
      return;
    }
    // Esc releases the lock: show the menu (TECH_PLAN §11.4 Esc menu), the hero stands still.
    if (this.active && this.lockedOnce) {
      this.lockedOnce = false;
      this.commander.setMenu(true);
    }
  }

  // ------------------------------------------------------------------ wheels (§11.6)

  private openWheel(kind: WheelKind): void {
    this.wheel = {
      kind,
      dx: 0,
      dy: 0,
      options: wheelOptions(this.state.side, kind),
      picked: null,
    };
    this.bump();
  }

  /** Closes the wheel; `choose` executes the highlighted option. */
  closeWheel(choose: boolean): void {
    const w = this.wheel;
    this.wheel = null;
    this.bump();
    if (w && choose && w.picked !== null) void this.chooseWheel(w.options[w.picked]!);
  }

  /** Executes a wheel option (castAbility options aim at the crosshair point). */
  async chooseWheel(option: WheelOption): Promise<CommandResult> {
    let point: { x: number; z: number } | undefined;
    if (option === 'castAbility1' || option === 'castAbility2') {
      const p = this.aimPoint();
      if (p) point = { x: p.x, z: p.z };
    }
    const res = await this.commander.cmd({ t: 'wheel', option, point });
    this.lastWheel = res.ok
      ? { option, ok: true }
      : { option, ok: false, reason: (res as { reason?: string }).reason };
    this.bump();
    return res;
  }

  /** Terrain point under the crosshair (null when the ray leaves the map). */
  aimPoint(): Vector3 | null {
    const own = this.predictor?.display();
    if (!own) return null;
    const eye = new Vector3(own.x, own.y + HERO.eyeHeight, own.z);
    const cp = Math.cos(this.pitch);
    const dir = new Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    const N = this.map.size;
    for (let d = HERO_LOCAL_FX.aimStep; d <= HERO_LOCAL_FX.aimRange; d += HERO_LOCAL_FX.aimStep) {
      const p = eye.clone().addScaledVector(dir, d);
      if (p.x < 0 || p.z < 0 || p.x > N || p.z > N) return null;
      const h = sampleHeight(this.map, p.x, p.z);
      if (p.y <= h) return new Vector3(p.x, h, p.z);
    }
    const p = eye.clone().addScaledVector(dir, HERO_LOCAL_FX.aimRange);
    return new Vector3(p.x, sampleHeight(this.map, p.x, p.z), p.z);
  }

  // ------------------------------------------------------------------ events

  onEvents(events: readonly SimEvent[], now = performance.now()): void {
    const id = this.ownId();
    for (const ev of events) {
      if (ev.t === 'damage' && id !== 0 && (ev.sourceId === id || ev.id === id)) {
        const e = this.state.latest.get(ev.id);
        this.damageNumbers = [
          ...this.damageNumbers.filter((d) => now - d.at < HERO_VIEW.damageNumberSeconds * 1000),
          {
            id: this.nextDmg++,
            text: String(Math.round(ev.amount)),
            x: ev.x,
            y: (e?.y ?? sampleHeight(this.map, ev.x, ev.z)) + 2,
            z: ev.z,
            at: now,
            taken: ev.id === id,
          },
        ].slice(-24);
        this.bump();
      } else if (ev.t === 'hero_ability' && ev.heroId !== id) {
        this.r.fx.play(
          {
            kind: 'burst',
            color: 0xffb060,
            pos: new Vector3(ev.x, ev.y + 1, ev.z),
            dir: new Vector3(0, 0, 1),
            radius: 1.5,
          },
          now,
        );
      }
    }
  }

  // ------------------------------------------------------------------ per frame

  private buttons(): number {
    let b = 0;
    const h = this.held;
    const down = (a: Parameters<typeof keyOf>[0]): boolean => [...h].some((c) => matches(a, c));
    if (down('heroJump')) b |= HeroButton.JUMP;
    if (down('heroSprint')) b |= HeroButton.SPRINT;
    if (this.dodgeQueued) b |= HeroButton.DODGE;
    if (!this.wheel) {
      if (this.mouse.l) b |= HeroButton.LMB;
      if (this.mouse.r) b |= HeroButton.RMB;
    }
    if (down('abilityQ')) b |= HeroButton.Q;
    if (down('abilityE')) b |= HeroButton.E;
    if (down('abilityR')) b |= HeroButton.R;
    return b;
  }

  private frameInput(): HeroInput {
    const h = this.held;
    const idle = this.commander.menuOpen;
    const f = idle ? 0 : (h.has(keyOf('heroForward')) ? 1 : 0) - (h.has(keyOf('heroBack')) ? 1 : 0);
    const s = idle ? 0 : (h.has(keyOf('heroRight')) ? 1 : 0) - (h.has(keyOf('heroLeft')) ? 1 : 0);
    return {
      seq: ++this.seq,
      dt: HERO.inputDt,
      moveX: s,
      moveZ: f,
      yaw: this.yaw,
      pitch: this.pitch,
      buttons: idle ? 0 : this.buttons(),
    };
  }

  /** Cooldown left (s) of an ability slot from the newest snapshot. */
  private cooldownLeft(slot: 'Q' | 'E' | 'R', now: number): number {
    const own = this.state.ownHero();
    const c = own?.hero?.abilityCooldowns[SLOT_INDEX[slot]] ?? 0;
    return c - (now - this.snapAt) / 1000;
  }

  /** Instant local effects for attacks and ability presses (TECH_PLAN §8.4). */
  private localFx(input: HeroInput, now: number, pressed: number): void {
    const cls = this.heroClass;
    const p = this.predictor?.display();
    if (!cls || !p) return;
    const own = this.state.ownHero();
    if (own && (own.flags & ViewFlag.STUNNED) !== 0) return;
    const cp = Math.cos(input.pitch);
    const dir = new Vector3(
      Math.sin(input.yaw) * cp,
      Math.sin(input.pitch),
      Math.cos(input.yaw) * cp,
    );
    const eye = new Vector3(p.x, p.y + HERO.eyeHeight, p.z);
    const play = (key: 'LMB' | 'Q' | 'E' | 'R'): void => {
      const fx = ABILITY_FX[cls][key];
      const aim = fx.atAim ? this.aimPoint() : null;
      this.r.fx.play(
        {
          kind: fx.kind,
          color: fx.color,
          pos:
            aim ??
            (fx.kind === 'ring' || fx.kind === 'burst' ? new Vector3(p.x, p.y + 0.8, p.z) : eye),
          dir,
          radius: fx.radius,
        },
        now,
      );
      this.viewModel?.attack();
    };
    const lmb = (input.buttons & HeroButton.LMB) !== 0;
    if (cls === 'archer') {
      // The bow fires on release of the charge.
      if (this.lmbWasDown && !lmb && now >= this.nextAttack) {
        play('LMB');
        this.nextAttack = now + ATTACK_INTERVAL.archer * 1000;
      }
    } else if (lmb && now >= this.nextAttack) {
      play('LMB');
      this.nextAttack = now + ATTACK_INTERVAL[cls] * 1000;
    }
    this.lmbWasDown = lmb;
    for (const [bit, key] of [
      [HeroButton.Q, 'Q'],
      [HeroButton.E, 'E'],
      [HeroButton.R, 'R'],
    ] as const) {
      if (pressed & bit && now >= this.castLock[key] && this.cooldownLeft(key, now) <= 0.1) {
        this.castLock[key] = now + HERO_LOCAL_FX.castLock * 1000;
        play(key);
        this.onCast?.(key);
      }
    }
  }

  private reconcile(now: number): void {
    const own = this.state.ownHero();
    const ho = this.state.hud?.ownHero;
    if (!this.predictor || !own || !ho) return;
    this.henv.refresh(this.state.latest.values(), this.state.side);
    this.predictor.reconcile(
      {
        x: own.x,
        y: own.y,
        z: own.z,
        vy: own.hero?.vy ?? 0,
        layer: own.layer,
        stunned: (own.flags & ViewFlag.STUNNED) !== 0,
      },
      ho.ack,
    );
    this.snapAt = now;
  }

  /** Called once per rendered frame. */
  update(dt: number, now: number, cam: CamState): void {
    const ho = this.state.hud?.ownHero;
    const want = !!ho && ho.heroMode && ho.alive;
    if (want && !this.active) this.enter();
    else if (!want && this.active) this.leave();
    if (this.state.snapshots !== this.seenSnap) {
      this.seenSnap = this.state.snapshots;
      if (this.active) this.reconcile(now);
    }
    const step = dt / HERO_VIEW.blendSeconds;
    this.blend = this.active ? Math.min(1, this.blend + step) : Math.max(0, this.blend - step);
    this.damageNumbers = this.damageNumbers.filter(
      (d) => now - d.at < HERO_VIEW.damageNumberSeconds * 1000,
    );

    const pr = this.predictor;
    if (this.active && pr) {
      this.acc += dt;
      let n = 0;
      let pressed = 0;
      let last: HeroInput | null = null;
      while (this.acc >= HERO.inputDt && n < HERO_VIEW.maxFramesPerRender) {
        this.acc -= HERO.inputDt;
        const prev = last?.buttons ?? pr.body.prevButtons;
        const inp = this.frameInput();
        this.dodgeQueued = false;
        pr.apply(inp);
        this.sendBuf.push(inp);
        pressed |= inp.buttons & ~prev;
        last = inp;
        n++;
      }
      if (this.acc > HERO.inputDt * 4) this.acc = 0;
      pr.update(dt);
      if (last) this.localFx(last, now, pressed);
      if (this.sendBuf.length > 0 && now - this.lastSend >= HERO_VIEW.sendIntervalMs) {
        this.lastSend = now;
        const buf = this.sendBuf;
        this.sendBuf = [];
        for (let i = 0; i < buf.length; i += HERO.maxInputsPerBatch) {
          this.sendInputs(buf.slice(i, i + HERO.maxInputsPerBatch));
        }
      }
      const aiming = this.heroClass === 'archer' && this.mouse.r && !this.wheel;
      const tf = aiming ? HERO_VIEW.archerAimFovDeg : HERO_VIEW.fovDeg;
      this.fov += (tf - this.fov) * Math.min(1, dt * 12);
      this.viewModel?.update(dt, Math.hypot(pr.body.vx, pr.body.vz) > 0.5, now);
    }
    if (this.blend > 0) {
      const p = pr ? pr.display() : (this.last ?? { x: cam.x, y: 0, z: cam.z });
      if (pr) this.last = p;
      this.r.applyHeroCamera(
        { x: p.x, y: p.y + HERO.eyeHeight, z: p.z },
        this.yaw,
        this.pitch,
        this.blend,
        cam,
        this.fov,
      );
    } else if (this.wasBlending) {
      this.r.resetHeroCamera();
    }
    this.wasBlending = this.blend > 0;
  }

  private last: { x: number; y: number; z: number } | null = null;
  private wasBlending = false;

  /** Predicted eye position (debug, e2e). */
  position(): { x: number; y: number; z: number } | null {
    return this.predictor?.display() ?? null;
  }

  dispose(): void {
    for (const f of this.off) f();
    if (this.active) this.leave();
  }
}

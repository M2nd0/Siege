/**
 * Ties a `GameSource` to the client state, the renderer, the commander camera and its input.
 * One instance per match view.
 */
import { ensureMapRegistered } from '../net/maps';
import {
  CAMERA,
  BOT_LEVELS,
  type BotLevel,
  NET as CLIENT_NET,
  getBuiltMap,
  type BuiltMap,
  type Command,
  type CommandResult,
  type WaveTemplate,
  type EquippedPair,
  type Side,
} from '@siege/shared';
import {
  clampCam,
  initialCam,
  panCam,
  panSpeed,
  rotateCam,
  zoomCam,
  type CamState,
} from '../camera/commanderCamera';
import { CommanderInput, type CamJump } from '../input/commanderInput';
import { dragPan } from '../input/mapping';
import type { GameSource, NetStatus, Unsub, Welcome } from '../net/GameSource';
import { AudioDirector } from '../audio/AudioDirector';
import { audio, type AudioStats } from '../audio/AudioManager';
import { loadModels, setModelsEnabled } from '../assets/models';
import { initPhysics } from '../fx/physics';
import { GameRenderer } from '../render/GameRenderer';
import { EMPTY_LOOK, lookOf, type Look } from '../render/cosmetics';
import { TutorialDirector, type TutorialEvent } from '../tutorial/director';
import { LocalSimSource } from '../local/LocalSimSource';
import { completeTutorial, type TutorialReward } from '../tutorial/complete';
import { Commander } from './Commander';
import { HeroMode } from './HeroMode';
import { MatchState } from './MatchState';
import { projectToScreen } from './selection';

export interface GameClientOptions {
  /** `overview`: fixed overview camera for screenshots (TECH_PLAN P6-3). */
  shot?: string | null;
  /** Private room code shown while waiting for the opponent. */
  roomCode?: string | null;
  /** Tutorial match: the scripted `TutorialDirector` runs on top of the local sim (§12.4). */
  tutorial?: boolean;
  /** Dev: `?simulateError=opponent` shows the opponent-disconnected banner (§11.1). */
  simulateOpponentAway?: boolean;
}

/** Change notification for React (`useSyncExternalStore`). */
export class UiStore {
  private cbs = new Set<() => void>();
  version = 0;
  subscribe = (cb: () => void): (() => void) => {
    this.cbs.add(cb);
    return () => this.cbs.delete(cb);
  };
  get = (): number => this.version;
  bump(): void {
    this.version++;
    for (const cb of this.cbs) cb();
  }
}

export interface SiegeDebug {
  state: MatchState;
  cam: () => CamState;
  setCam: (c: Partial<CamState>) => void;
  sampleColors: () => number;
  commander: () => Commander | null;
  hero: () => HeroMode | null;
  /** CSS position of a world point on the canvas (e2e clicks). */
  toScreen: (x: number, y: number, z: number) => { x: number; y: number } | null;
  setFog: (on: boolean) => void;
  entityCount: () => number;
  battle: () => Record<string, number>;
  /** Cosmetic looks of player 0 and 1 (e2e). */
  looks: () => [Look, Look];
  welcome: Welcome | null;
  /** Audio manager counters and the cue log (e2e, leak checks). */
  audio: () => { stats: AudioStats; log: string[] };
  /** K1/K2/K4 feedback state: recent markers, order line segments, bars drawn (e2e). */
  feedback: () => {
    markers: { kind: string; grey: boolean; reason: string }[];
    lineSegs: number;
    bars: number;
  };
  shotReady: boolean;
}

/** Test hooks of the tutorial (`?tutorial=1`, P15-3). */
export interface SiegeTestHooks {
  tutorial: {
    stepId: () => string | null;
    index: () => number;
    finished: () => boolean;
    waiting: () => boolean;
    /** "Continue" of a paused step. */
    dismiss: () => void;
    /** Completes the current step without the action. */
    skip: () => void;
    /** The bot gives up the running round (the player wins it). */
    winRound: () => void;
    reward: () => TutorialReward | null;
  };
  /** Sends a command through the same path as the UI. */
  send: (c: Command) => Promise<CommandResult>;
}

declare global {
  interface Window {
    __siege?: SiegeDebug;
    __siegeTest?: SiegeTestHooks;
    /** parallax-threejs prerequisite (scene inspection tools). */
    scene?: unknown;
    /** threejs-devtools-mcp camera discovery (the camera is not a scene child). */
    __THREE_CAMERA__?: unknown;
  }
}

export class GameClient {
  state: MatchState;
  readonly ui = new UiStore();
  commander: Commander | null = null;
  hero: HeroMode | null = null;
  map: BuiltMap | null = null;
  private renderer: GameRenderer | null = null;
  private input: CommanderInput | null = null;
  private cam: CamState = initialCam(128, 128);
  /** Eased camera jump destination. */
  private goal: { x: number; z: number } | null = null;
  /** Smoothed zoom target (m) and keyboard-pan velocity (-1..1 per axis): eased, never stepped. */
  private zoomGoal: number | null = null;
  private panVel = { right: 0, forward: 0 };
  private unsubs: Unsub[] = [];
  private raf = 0;
  private last = 0;
  private closed = false;
  private welcome: Welcome | null = null;
  private seen = { state: -1, cmd: -1, at: 0 };
  netStatus: NetStatus = 'open';
  /** Scripted tutorial (null in normal matches). */
  tutorial: TutorialDirector | null = null;
  tutorialReward: TutorialReward | null = null;
  /** The opponent is away: reconnect grace period ends at `until` (performance.now ms). */
  opponentAway: { until: number } | null = null;
  private camSeen: { x: number; z: number } | null = null;
  /** Equipped cosmetics of player 0 and 1 (§13); applied by `lookFor`. */
  equipped: EquippedPair | null = null;
  private looks: [Look, Look] = [EMPTY_LOOK, EMPTY_LOOK];
  /** Newest saved wave templates from the server (applied once the commander exists). */
  private savedTemplates: (WaveTemplate | null)[] | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly source: GameSource,
    private readonly opts: GameClientOptions = {},
  ) {
    this.state = new MatchState(source.tickMs);
    this.audioDirector = new AudioDirector(audio, () => ({
      side: this.state.side,
      me: this.state.me,
      typeOf: (id) => this.state.typeOf(id),
      kindOf: (id) => this.state.kindOf(id),
      posOf: (id) => this.state.posOf(id),
    }));
    if (opts.tutorial) {
      this.tutorial = new TutorialDirector(
        { typeOf: (id) => this.state.typeOf(id) },
        (op) => (this.source instanceof LocalSimSource ? this.source.control(op) : undefined),
        () => {
          this.ui.bump();
          if (this.tutorial?.finished && !this.tutorialDone) {
            this.tutorialDone = true;
            void completeTutorial().then((r) => {
              this.tutorialReward = r;
              this.ui.bump();
            });
          }
        },
      );
    }
    if (opts.simulateOpponentAway) {
      this.opponentAway = { until: performance.now() + CLIENT_NET.disconnectGraceSeconds * 1000 };
    }
    this.state.onAnnounce = this.audioDirector.onAnnounce;
    this.state.onError = () => audio.play('ui_error');
  }

  private tutorialDone = false;

  /** Match audio (TECH_PLAN §14.2). */
  readonly audioDirector: AudioDirector;

  private setCosmetics(p: EquippedPair | null): void {
    this.equipped = p;
    this.looks = [lookOf(p?.[0]), lookOf(p?.[1])];
  }

  /** Cosmetic look of the owner of `side` (the viewer's own side belongs to `state.me`). */
  private lookFor(side: Side): Look {
    const hud = this.state.hud;
    if (!hud) return EMPTY_LOOK;
    const player = side === hud.side ? hud.me : hud.me === 0 ? 1 : 0;
    return this.looks[player];
  }

  async start(): Promise<void> {
    this.unsubs.push(
      this.source.onSnapshot((s) => this.state.applySnapshot(s, performance.now())),
      this.source.onEvents((e) => {
        this.state.applyEvents(e);
        for (const ev of e) {
          if (ev.t === 'round_end' && this.state.hud)
            this.feedTutorial({
              k: 'roundEnd',
              round: ev.round,
              won: ev.winner === this.state.hud.me,
            });
        }
        this.renderer?.battle.onEvents(e);
        this.renderer?.entities.onEvents(e, performance.now());
        this.hero?.onEvents(e);
        this.audioDirector.onEvents(e);
      }),
      this.source.onMatchEnd((m) => {
        this.state.applyMatchEnd(m);
        this.audioDirector.onMatchEnd(m.winner);
      }),
      this.source.onTemplates((t) => {
        this.savedTemplates = t;
      }),
      this.source.onCosmetics((p) => this.setCosmetics(p)),
      ...(this.source.onOpponent
        ? [
            this.source.onOpponent((p) => {
              this.opponentAway = p.connected
                ? null
                : { until: performance.now() + p.graceSeconds * 1000 };
              this.ui.bump();
            }),
          ]
        : []),
      this.source.onStatus((st) => {
        this.netStatus = st;
        this.ui.bump();
      }),
    );
    audio.unlock();
    this.audioDirector.start();
    const welcome = await this.source.connect();
    if (this.closed) return;
    this.welcome = welcome;
    await ensureMapRegistered(welcome.mapId);
    this.map = getBuiltMap(welcome.mapId);
    this.state.mapSize = this.map.size;
    // Real models (P12); `?placeholders=1` or a load failure keeps the P6 placeholders.
    if (new URLSearchParams(location.search).has('placeholders')) setModelsEnabled(false);
    else await loadModels();
    await initPhysics().catch(() => undefined);
    if (this.closed) return;
    this.renderer = new GameRenderer(this.host, this.map);
    this.renderer.entities.look = (side) => this.lookFor(side);
    this.setCosmetics(this.equipped ?? welcome.matchConfig.equipped ?? null);
    const canvas = this.renderer.renderer.domElement;
    this.input = new CommanderInput(canvas);
    this.commander = new Commander(
      canvas,
      this.renderer,
      this.state,
      this.map,
      (c) => this.send(c),
      (x, z) => this.focus(x, z),
    );
    this.commander.onAck = () => audio.play('unit_ack');
    this.hero = new HeroMode(
      this.host,
      this.renderer,
      this.state,
      this.map,
      (c) => this.send(c),
      (i) => this.source.sendHeroInputs(i),
      this.commander,
    );
    this.hero.onCast = (key) => this.feedTutorial({ k: 'cast', key });
    const cmdr = this.commander;
    this.input.blockKey = (code) => cmdr.blocksKey(code);
    window.addEventListener('resize', this.onResize);
    if (this.opts.shot === 'overview') {
      const o = CAMERA.overview;
      this.cam = { x: o.x, z: o.z, height: o.height, yaw: (o.yawDeg * Math.PI) / 180 };
      this.input.enabled = false;
      // A map overview, not a player view: no fog-of-war shading.
      this.renderer.fog.setEnabled(false);
    }
    if (import.meta.env.DEV || this.opts.shot) this.exposeDebug();
    this.exposeTest();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Round whose start view was placed (roles swap every round). */
  private placedRound = 0;

  private initialFor(): void {
    const hud = this.state.hud;
    if (!hud || this.opts.shot || this.placedRound === hud.round) return;
    this.placedRound = hud.round;
    this.goal = null;
    const def = this.map!.def;
    if (this.state.side === 'ATT') {
      this.cam = { ...initialCam(def.attackerSpawn.x - 20, def.attackerSpawn.z), yaw: Math.PI / 2 };
    } else {
      this.cam = { ...initialCam(def.castleCenter.x + 8, def.castleCenter.z), yaw: -Math.PI / 2 };
    }
  }

  /** Fatal connection error, if any (online only). */
  netError(): { code: string; message: string } | null {
    return this.netStatus === 'error' ? (this.source.errorInfo ?? null) : null;
  }

  /** Bot difficulty of an online bot match (rematch against the same level). */
  get rematchBot(): BotLevel | null {
    const b = this.welcome?.matchConfig.bot;
    return this.isOnline && b && (BOT_LEVELS as readonly string[]).includes(b)
      ? (b as BotLevel)
      : null;
  }

  get isOnline(): boolean {
    return !(this.source instanceof LocalSimSource);
  }

  get roomCode(): string | null {
    return this.opts.roomCode ?? null;
  }

  get pingMs(): number {
    return this.source.pingMs;
  }

  /** Screenshot mode: no HUD. */
  get shot(): boolean {
    return !!this.opts.shot;
  }

  send(c: Command): Promise<CommandResult> {
    const p = this.source.sendCommand(c);
    if (this.tutorial) void p.then((r) => this.feedTutorial({ k: 'cmd', cmd: c, ok: r.ok }));
    return p;
  }

  feedTutorial(e: TutorialEvent): void {
    this.tutorial?.feed(e);
  }

  /** The local source when it can feed the unit debug overlay (practice/bot matches only). */
  debugSource(): LocalSimSource | null {
    return this.source instanceof LocalSimSource ? this.source : null;
  }

  /** Eases the camera to a map point (minimap click, group double-tap, wave focus). */
  focus(x: number, z: number): void {
    this.goal = { x, z };
  }

  /** CSS position of a world point on the canvas, null behind the camera. */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    if (!this.renderer) return null;
    const { w, h } = this.renderer.viewSize();
    return projectToScreen(this.renderer.viewProj(), x, y, z, w, h);
  }

  /** Camera target and yaw (minimap view marker). */
  camera(): CamState {
    return { ...this.cam };
  }

  private jump(j: CamJump): void {
    const s = this.state;
    const p = j === 'hero' ? s.ownHero() : j === 'core' ? s.core() : s.lastAttacked;
    if (p) this.goal = { x: p.x, z: p.z };
  }

  private frame = (t: number): void => {
    if (this.closed || !this.renderer || !this.map) return;
    const dt = Math.min(0.1, (t - this.last) / 1000);
    this.last = t;
    this.initialFor();
    const size = this.map.size;
    if (this.input)
      this.input.enabled = !this.opts.shot && !this.commander?.menuOpen && !this.hero?.cameraActive;
    if (this.input?.enabled) {
      const i = this.input.intent();
      const c = this.input.consume();
      for (const j of c.jumps) this.jump(j);
      // Keyboard / edge pan eases in and out instead of starting and stopping at full speed.
      const pk = 1 - Math.exp(-12 * dt);
      this.panVel.right += (i.right - this.panVel.right) * pk;
      this.panVel.forward += (i.forward - this.panVel.forward) * pk;
      if (!i.right && Math.abs(this.panVel.right) < 0.01) this.panVel.right = 0;
      if (!i.forward && Math.abs(this.panVel.forward) < 0.01) this.panVel.forward = 0;
      if (i.right || i.forward) this.goal = null;
      if (this.panVel.right || this.panVel.forward) {
        const v = panSpeed(this.cam) * dt;
        this.cam = panCam(this.cam, this.panVel.right * v, this.panVel.forward * v, size);
      }
      if (c.panPx.x || c.panPx.y) {
        this.goal = null;
        const d = dragPan(c.panPx.x, c.panPx.y, this.cam.height);
        this.cam = panCam(this.cam, d.right, d.forward, size);
      }
      if (c.wheel) {
        const from = this.zoomGoal ?? this.cam.height;
        this.zoomGoal = zoomCam({ ...this.cam, height: from }, c.wheel, size).height;
      }
      if (c.dragYaw) this.cam = rotateCam(this.cam, c.dragYaw);
    }
    if (this.zoomGoal !== null) {
      const k = 1 - Math.exp(-14 * dt);
      const h = this.cam.height + (this.zoomGoal - this.cam.height) * k;
      this.cam = { ...this.cam, height: Math.abs(this.zoomGoal - h) < 0.02 ? this.zoomGoal : h };
      if (this.cam.height === this.zoomGoal) this.zoomGoal = null;
    }
    if (this.goal) {
      const k = 1 - Math.exp(-CAMERA.followLerp * dt);
      this.cam = clampCam(
        {
          ...this.cam,
          x: this.cam.x + (this.goal.x - this.cam.x) * k,
          z: this.cam.z + (this.goal.z - this.cam.z) * k,
        },
        size,
      );
      if (Math.hypot(this.goal.x - this.cam.x, this.goal.z - this.cam.z) < 0.05) this.goal = null;
    }
    const now = performance.now();
    if (this.tutorial) this.trackTutorial();
    this.hero?.update(dt, now, this.cam);
    if (!this.hero?.cameraActive) this.renderer.applyCamera(this.cam);
    this.commander?.update(now);
    this.renderer.render(this.state, now);
    this.updateListener();
    // React refresh: at once for UI changes, at most 10 Hz for snapshot-driven fields.
    const cv = (this.commander?.version ?? 0) + (this.hero?.version ?? 0);
    const sv = this.state.version;
    if (cv !== this.seen.cmd || (sv !== this.seen.state && now - this.seen.at >= 100)) {
      this.seen = { state: sv, cmd: cv, at: now };
      this.ui.bump();
    }
    if (window.__siege && !window.__siege.shotReady && this.state.snapshots > 3) {
      window.__siege.shotReady = true;
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  /** Listener = the ground point under the camera view (commander) or the hero camera. */
  private updateListener(): void {
    const r = this.renderer;
    if (!r) return;
    const e = r.camera.matrixWorld.elements;
    const rx = e[0] ?? 1;
    const rz = e[2] ?? 0;
    const len = Math.hypot(rx, rz) || 1;
    const p = this.hero?.cameraActive ? r.camera.position : this.cam;
    this.audioDirector.setListener(p.x, p.z, rx / len, rz / len);
  }

  /** Camera movement and the current round for the tutorial director. */
  private trackTutorial(): void {
    const hud = this.state.hud;
    if (hud) this.tutorial?.setRound(hud.round);
    const c = this.cam;
    if (!this.camSeen || this.placedRound !== this.camRound) {
      this.camSeen = { x: c.x, z: c.z };
      this.camRound = this.placedRound;
    } else if (Math.hypot(c.x - this.camSeen.x, c.z - this.camSeen.z) > 4) {
      this.camSeen = { x: c.x, z: c.z };
      this.feedTutorial({ k: 'cam' });
    }
  }
  private camRound = -1;

  private exposeTest(): void {
    const t = this.tutorial;
    if (!t) return;
    window.__siegeTest = {
      tutorial: {
        stepId: () => t.step?.id ?? null,
        index: () => t.index,
        finished: () => t.finished,
        waiting: () => t.waiting,
        dismiss: () => t.dismiss(),
        skip: () => t.advance(),
        winRound: () =>
          this.source instanceof LocalSimSource ? this.source.control('winRound') : undefined,
        reward: () => this.tutorialReward,
      },
      send: (c) => this.send(c),
    };
  }

  private onResize = (): void => this.renderer?.resize();

  private exposeDebug(): void {
    const r = this.renderer!;
    window.scene = r.scene;
    window.__THREE_CAMERA__ = r.camera;
    window.__siege = {
      state: this.state,
      cam: () => ({ ...this.cam }),
      setCam: (c) => {
        this.goal = null;
        this.zoomGoal = null;
        this.cam = clampCam({ ...this.cam, ...c }, this.map!.size);
      },
      sampleColors: () => r.sampleColors(),
      commander: () => this.commander,
      hero: () => this.hero,
      toScreen: (x, y, z) => {
        const { w, h } = r.viewSize();
        return projectToScreen(r.viewProj(), x, y, z, w, h);
      },
      setFog: (on) => r.fog.setEnabled(on),
      entityCount: () => r.entities.count,
      battle: () => ({ ...r.battle.stats, ...r.battle.live }),
      looks: () => this.looks,
      welcome: this.welcome,
      audio: () => ({ stats: audio.stats(), log: [...audio.log] }),
      feedback: () => ({
        markers: (this.commander?.markers.recent() ?? []).map((m) => ({
          kind: m.kind,
          grey: m.grey,
          reason: m.reason,
        })),
        lineSegs: r.overlays.lineCount,
        bars: r.entities.stats.bars,
      }),
      shotReady: false,
    };
  }

  close(): void {
    this.closed = true;
    cancelAnimationFrame(this.raf);
    for (const u of this.unsubs) u();
    window.removeEventListener('resize', this.onResize);
    this.input?.dispose();
    this.hero?.dispose();
    this.commander?.dispose();
    this.renderer?.dispose();
    this.audioDirector.dispose();
    this.source.close();
    if (this.tutorial) delete window.__siegeTest;
    if (window.__siege?.state === this.state) {
      delete window.__siege;
      delete window.scene;
      delete window.__THREE_CAMERA__;
    }
  }
}

/**
 * Ties a `GameSource` to the client state, the renderer, the commander camera and its input.
 * One instance per match view.
 */
import {
  CAMERA,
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
import type { GameSource, NetStatus, Unsub, Welcome } from '../net/GameSource';
import { AudioDirector } from '../audio/AudioDirector';
import { audio, type AudioStats } from '../audio/AudioManager';
import { loadModels, setModelsEnabled } from '../assets/models';
import { initPhysics } from '../fx/physics';
import { GameRenderer } from '../render/GameRenderer';
import { EMPTY_LOOK, lookOf, type Look } from '../render/cosmetics';
import { Commander } from './Commander';
import { HeroMode } from './HeroMode';
import { MatchState } from './MatchState';
import { projectToScreen } from './selection';

export interface GameClientOptions {
  /** `overview`: fixed overview camera for screenshots (TECH_PLAN P6-3). */
  shot?: string | null;
  /** Private room code shown while waiting for the opponent. */
  roomCode?: string | null;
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
  shotReady: boolean;
}

declare global {
  interface Window {
    __siege?: SiegeDebug;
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
  private unsubs: Unsub[] = [];
  private raf = 0;
  private last = 0;
  private closed = false;
  private welcome: Welcome | null = null;
  private seen = { state: -1, cmd: -1, at: 0 };
  netStatus: NetStatus = 'open';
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
    this.state.onAnnounce = this.audioDirector.onAnnounce;
    this.state.onError = () => audio.play('ui_error');
  }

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
        this.renderer?.battle.onEvents(e);
        this.hero?.onEvents(e);
        this.audioDirector.onEvents(e);
      }),
      this.source.onMatchEnd((m) => {
        this.state.applyMatchEnd(m);
        this.audioDirector.onMatchEnd(m.winner);
      }),
      this.source.onTemplates((t) => {
        this.savedTemplates = t;
        this.commander?.setTemplates(t);
      }),
      this.source.onCosmetics((p) => this.setCosmetics(p)),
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
    this.map = getBuiltMap(welcome.mapId);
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
    this.hero = new HeroMode(
      this.host,
      this.renderer,
      this.state,
      this.map,
      (c) => this.send(c),
      (i) => this.source.sendHeroInputs(i),
      this.commander,
    );
    if (this.savedTemplates) this.commander.setTemplates(this.savedTemplates);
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
    return this.source.sendCommand(c);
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
      if (i.right || i.forward) {
        this.goal = null;
        const v = panSpeed(this.cam) * dt;
        this.cam = panCam(this.cam, i.right * v, i.forward * v, size);
      }
      if (c.wheel) this.cam = zoomCam(this.cam, c.wheel, size);
      if (i.rotate || c.dragYaw)
        this.cam = rotateCam(this.cam, i.rotate * CAMERA.rotateSpeed * dt + c.dragYaw);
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
    if (window.__siege?.state === this.state) {
      delete window.__siege;
      delete window.scene;
      delete window.__THREE_CAMERA__;
    }
  }
}

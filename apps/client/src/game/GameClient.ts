/**
 * Ties a `GameSource` to the client state, the renderer, the commander camera and its input.
 * One instance per match view.
 */
import { CAMERA, getBuiltMap, type BuiltMap } from '@siege/shared';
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
import type { GameSource, Unsub, Welcome } from '../net/GameSource';
import { GameRenderer } from '../render/GameRenderer';
import { MatchState, type HudInfo } from './MatchState';

export interface GameClientOptions {
  /** `overview`: fixed overview camera for screenshots (TECH_PLAN P6-3). */
  shot?: string | null;
  onHud?: (h: HudInfo) => void;
}

export interface SiegeDebug {
  state: MatchState;
  cam: () => CamState;
  setCam: (c: Partial<CamState>) => void;
  sampleColors: () => number;
  setFog: (on: boolean) => void;
  entityCount: () => number;
  welcome: Welcome | null;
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
  private renderer: GameRenderer | null = null;
  private input: CommanderInput | null = null;
  private map: BuiltMap | null = null;
  private cam: CamState = initialCam(128, 128);
  /** Eased camera jump destination. */
  private goal: { x: number; z: number } | null = null;
  private unsubs: Unsub[] = [];
  private raf = 0;
  private last = 0;
  private closed = false;
  private welcome: Welcome | null = null;
  private lastHudKey = '';

  constructor(
    private readonly host: HTMLElement,
    private readonly source: GameSource,
    private readonly opts: GameClientOptions = {},
  ) {
    this.state = new MatchState(source.tickMs);
  }

  async start(): Promise<void> {
    this.unsubs.push(
      this.source.onSnapshot((s) => this.state.applySnapshot(s, performance.now())),
      this.source.onEvents((e) => this.state.applyEvents(e)),
    );
    const welcome = await this.source.connect();
    if (this.closed) return;
    this.welcome = welcome;
    this.map = getBuiltMap(welcome.mapId);
    this.renderer = new GameRenderer(this.host, this.map);
    this.input = new CommanderInput(this.renderer.renderer.domElement);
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

  private placedInitialCam = false;

  private initialFor(): void {
    if (this.placedInitialCam || !this.state.hud || this.opts.shot) return;
    this.placedInitialCam = true;
    const def = this.map!.def;
    if (this.state.side === 'ATT') {
      this.cam = { ...initialCam(def.attackerSpawn.x - 20, def.attackerSpawn.z), yaw: Math.PI / 2 };
    } else {
      this.cam = { ...initialCam(def.castleCenter.x + 8, def.castleCenter.z), yaw: -Math.PI / 2 };
    }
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
    this.renderer.applyCamera(this.cam);
    this.renderer.render(this.state, performance.now());
    const hud = this.state.hud;
    if (hud && this.opts.onHud) {
      const key = `${hud.phase}|${Math.ceil(hud.phaseTimeLeft)}|${hud.round}|${hud.score}|${hud.side}|${hud.gold}`;
      if (key !== this.lastHudKey) {
        this.lastHudKey = key;
        this.opts.onHud(hud);
      }
    }
    if (window.__siege && !window.__siege.shotReady && this.state.snapshots > 3) {
      window.__siege.shotReady = true;
    }
    this.raf = requestAnimationFrame(this.frame);
  };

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
      setFog: (on) => r.fog.setEnabled(on),
      entityCount: () => r.entities.count,
      welcome: this.welcome,
      shotReady: false,
    };
  }

  close(): void {
    this.closed = true;
    cancelAnimationFrame(this.raf);
    for (const u of this.unsubs) u();
    window.removeEventListener('resize', this.onResize);
    this.input?.dispose();
    this.renderer?.dispose();
    this.source.close();
    if (window.__siege?.state === this.state) {
      delete window.__siege;
      delete window.scene;
      delete window.__THREE_CAMERA__;
    }
  }
}

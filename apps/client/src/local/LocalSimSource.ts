/**
 * `GameSource` backed by the simulation in a Web Worker (TECH_PLAN §11.2), with a simulated
 * network (`latency`, `jitter`, `loss`) applied to both directions.
 */
import {
  CLIENT,
  MsgType,
  decodeMsg,
  decodeSnapshot,
  encodeMsg,
  type ClientMsg,
  type Command,
  type CommandResult,
  type HeroInput,
  type MatchEndMsg,
  type ServerMsg,
  type EquippedPair,
  type Snapshot,
  type WaveTemplate,
} from '@siege/shared';
import { TICK_DT, type SimEvent } from '@siege/sim';
import type { MapDocument } from '@siege/shared';
import {
  Listeners,
  type GameSource,
  type NetStatus,
  type Unsub,
  type Welcome,
} from '../net/GameSource';
import { NetLink } from './netSim';
import type { LocalParams } from './params';
import type { WorkerCtl, WorkerDebugMsg, WorkerInit } from './simWorker';
import type { UnitDebugFrame } from '@siege/sim';

export class LocalSimSource implements GameSource {
  readonly tickMs: number;
  private worker: Worker | null = null;
  private up: NetLink<Uint8Array> | null = null;
  private down: NetLink<Uint8Array> | null = null;
  private readonly snapshots = new Listeners<Snapshot>();
  private readonly events = new Listeners<SimEvent[]>();
  private readonly matchEnds = new Listeners<MatchEndMsg>();
  private readonly templates = new Listeners<(WaveTemplate | null)[]>();
  private readonly cosmetics = new Listeners<EquippedPair>();
  private readonly debugFrames = new Listeners<UnitDebugFrame>();
  private readonly debugNavs = new Listeners<{ version: number; rle: number[]; size: number }>();
  private readonly pending = new Map<number, (r: CommandResult) => void>();
  private nextCid = 1;
  private lastTick = 0;
  private welcome: ((w: Welcome) => void) | null = null;

  constructor(
    private readonly params: LocalParams,
    private readonly mapDoc?: MapDocument,
  ) {
    this.tickMs = (TICK_DT * 1000) / (params.fast ? CLIENT.fastSpeed : 1);
  }

  connect(): Promise<Welcome> {
    const worker = new Worker(new URL('./simWorker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    this.up = new NetLink(this.params.net, (bytes) => worker.postMessage(bytes));
    this.down = new NetLink(this.params.net, (bytes) => this.onServer(bytes));
    worker.onmessage = (ev: MessageEvent<Uint8Array | WorkerDebugMsg>) => {
      const d = ev.data;
      if (d instanceof Uint8Array) this.down?.send(d);
      else if (d.type === 'debug') this.debugFrames.emit(d.frame);
      else this.debugNavs.emit(d);
    };
    worker.onerror = (ev) => console.error('sim worker error', ev.message);
    const p = new Promise<Welcome>((resolve) => (this.welcome = resolve));
    const init: WorkerInit = { type: 'init', params: this.params, mapDoc: this.mapDoc };
    worker.postMessage(init);
    return p;
  }

  private send(msg: ClientMsg): void {
    this.up?.send(encodeMsg(msg));
  }

  private onServer(bytes: Uint8Array): void {
    const msg = decodeMsg<ServerMsg<SimEvent>>(bytes);
    switch (msg[0]) {
      case MsgType.welcome:
        // Dev only: `?eq0=…&eq1=…` equips cosmetics for both players of the local match.
        if (this.params.equipped) msg[1].matchConfig.equipped = this.params.equipped;
        this.welcome?.(msg[1]);
        this.welcome = null;
        break;
      case MsgType.snapshot: {
        const snap = decodeSnapshot(msg[1]);
        this.lastTick = snap.tick;
        this.snapshots.emit(snap);
        break;
      }
      case MsgType.events:
        this.events.emit(msg[1]);
        break;
      case MsgType.cmdResult: {
        const { cid, ...res } = msg[1];
        this.pending.get(cid)?.(res as CommandResult);
        this.pending.delete(cid);
        break;
      }
      case MsgType.matchEnd:
        this.matchEnds.emit(msg[1]);
        break;
      case MsgType.templates:
        this.templates.emit(msg[1]);
        break;
      default:
        break;
    }
  }

  sendCommand(command: Command): Promise<CommandResult> {
    const cid = this.nextCid++;
    return new Promise((resolve) => {
      this.pending.set(cid, resolve);
      this.send([MsgType.cmd, { cid, command }]);
    });
  }

  sendHeroInputs(inputs: HeroInput[]): void {
    if (inputs.length > 0) this.send([MsgType.heroInput, { inputs, ack: this.lastTick }]);
  }

  onSnapshot(cb: (s: Snapshot) => void): Unsub {
    return this.snapshots.add(cb);
  }

  onEvents(cb: (e: SimEvent[]) => void): Unsub {
    return this.events.add(cb);
  }

  onMatchEnd(cb: (m: MatchEndMsg) => void): Unsub {
    return this.matchEnds.add(cb);
  }

  onTemplates(cb: (t: (WaveTemplate | null)[]) => void): Unsub {
    return this.templates.add(cb);
  }

  onCosmetics(cb: (p: EquippedPair) => void): Unsub {
    return this.cosmetics.add(cb);
  }

  onStatus(_cb: (s: NetStatus) => void): Unsub {
    return () => undefined;
  }

  /** Tutorial control (pause, resume, test-only round win). */
  control(op: WorkerCtl['op']): void {
    const msg: WorkerCtl = { type: 'ctl', op };
    this.worker?.postMessage(msg);
  }

  /**
   * Unit debug overlay data (UNIT_CONTROL v1.2 D1). Only this local/bot/practice source has it;
   * the network source (ranked and private online matches) does not, so the overlay is off there.
   */
  onDebug(cb: (f: UnitDebugFrame) => void): Unsub {
    return this.debugFrames.add(cb);
  }

  onDebugNav(cb: (n: { version: number; rle: number[]; size: number }) => void): Unsub {
    return this.debugNavs.add(cb);
  }

  /** Simulated round trip. */
  get pingMs(): number {
    return this.params.net.latency * 2;
  }

  close(): void {
    this.up?.close();
    this.down?.close();
    this.worker?.terminate();
    this.worker = null;
    this.snapshots.clear();
    this.events.clear();
    this.matchEnds.clear();
    this.templates.clear();
    this.cosmetics.clear();
    this.debugFrames.clear();
    this.debugNavs.clear();
    this.pending.clear();
  }
}

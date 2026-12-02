/**
 * `GameSource` over a WebSocket to `MatchDO` (TECH_PLAN §8, §11.2).
 *
 * Send rates are low on purpose (Workers Free plan): hero mode sends the buffered input frames
 * together with the snapshot ack as ONE message every 50 ms, commander mode only an ack every
 * 200 ms. After an unexpected close the socket reconnects (same guest id → same slot); the
 * server answers with welcome, the saved wave templates and a full snapshot.
 */
import {
  MsgType,
  NET,
  PROTOCOL_VERSION,
  decodeMsg,
  decodeSnapshot,
  encodeMsg,
  type ClientMsg,
  type Command,
  type CommandResult,
  type EquippedPair,
  type ErrorCode,
  type HeroInput,
  type MatchEndMsg,
  type ServerMsg,
  type Snapshot,
  type WaveTemplate,
} from '@siege/shared';
import type { SimEvent } from '@siege/sim';
import { Listeners, type GameSource, type NetStatus, type Unsub, type Welcome } from './GameSource';

export interface NetworkSourceOptions {
  matchId: string;
  guestId: string;
  /** Access JWT when logged in; default `guest:<guestId>`. */
  token?: string;
  /** Page origin for the WebSocket URL; defaults to `window.location`. */
  base?: { protocol: string; host: string };
  build?: string;
}

/** Error codes after which reconnecting is pointless. */
const FATAL: ReadonlySet<ErrorCode> = new Set([
  'VERSION',
  'AUTH',
  'FULL',
  'NOT_FOUND',
  'EXPIRED',
  'RATE',
]);

export class NetworkSource implements GameSource {
  readonly tickMs = 50;
  pingMs = 0;
  status: NetStatus = 'connecting';
  errorInfo: { code: ErrorCode; message: string } | null = null;
  private ws: WebSocket | null = null;
  private closed = false;
  private everWelcomed = false;
  private welcomeCb: ((w: Welcome) => void) | null = null;
  private welcomeFail: ((e: Error) => void) | null = null;
  private readonly snapshots = new Listeners<Snapshot>();
  private readonly events = new Listeners<SimEvent[]>();
  private readonly matchEnds = new Listeners<MatchEndMsg>();
  private readonly templates = new Listeners<(WaveTemplate | null)[]>();
  private readonly cosmetics = new Listeners<EquippedPair>();
  private readonly opponents = new Listeners<{ connected: boolean; graceSeconds: number }>();
  private readonly statuses = new Listeners<NetStatus>();
  private readonly pending = new Map<number, (r: CommandResult) => void>();
  private nextCid = 1;
  private lastTick = 0;
  private inputBuf: HeroInput[] = [];
  private lastSend = 0;
  private sendTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private lostAt = 0;

  constructor(private readonly opts: NetworkSourceOptions) {}

  private url(): string {
    const b = this.opts.base ?? window.location;
    const proto = b.protocol === 'https:' ? 'wss' : 'ws';
    const token = encodeURIComponent(this.opts.token ?? `guest:${this.opts.guestId}`);
    return `${proto}://${b.host}/ws/match/${encodeURIComponent(this.opts.matchId)}?token=${token}`;
  }

  private setStatus(s: NetStatus): void {
    if (this.status === s) return;
    this.status = s;
    this.statuses.emit(s);
  }

  connect(): Promise<Welcome> {
    return new Promise<Welcome>((resolve, reject) => {
      this.welcomeCb = resolve;
      this.welcomeFail = reject;
      this.open();
    });
  }

  private open(): void {
    if (this.closed) return;
    const ws = new WebSocket(this.url());
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.sendRaw([
        MsgType.hello,
        { protocolVersion: PROTOCOL_VERSION, clientBuild: this.opts.build ?? 'dev' },
      ]);
    };
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) this.onServer(new Uint8Array(ev.data));
    };
    ws.onclose = () => {
      if (this.ws === ws) this.onLost();
    };
    ws.onerror = () => {
      /* followed by close */
    };
  }

  private onLost(): void {
    this.stopTimers();
    this.ws = null;
    if (this.closed || this.status === 'error') return;
    if (!this.everWelcomed) {
      // Never connected: a missing room / match, not a dropped link.
      this.fatal('NOT_FOUND', 'Could not connect to the match');
      return;
    }
    if (this.attempt === 0) this.lostAt = Date.now();
    if (Date.now() - this.lostAt > NET.reconnectGiveUpSeconds * 1000) {
      this.fatal('EXPIRED', 'Connection lost');
      return;
    }
    this.setStatus('reconnecting');
    const delays = NET.reconnectDelaysMs;
    const delay = delays[Math.min(this.attempt, delays.length - 1)]!;
    this.attempt++;
    this.retryTimer = setTimeout(() => this.open(), delay);
  }

  private fatal(code: ErrorCode, message: string): void {
    this.errorInfo = { code, message };
    this.setStatus('error');
    this.welcomeFail?.(new Error(message));
    this.welcomeFail = this.welcomeCb = null;
    this.stopTimers();
    try {
      this.ws?.close();
    } catch {
      /* closed */
    }
  }

  private stopTimers(): void {
    if (this.sendTimer) clearInterval(this.sendTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.sendTimer = this.pingTimer = this.retryTimer = null;
  }

  private startTimers(): void {
    this.stopTimers();
    this.sendTimer = setInterval(() => this.flush(), NET.heroSendMs);
    this.pingTimer = setInterval(
      () => this.sendRaw([MsgType.ping, { t: performance.now() }]),
      NET.pingMs,
    );
    this.sendRaw([MsgType.ping, { t: performance.now() }]);
  }

  /** Hero mode: inputs + ack in one message; commander mode: ack every 200 ms. */
  private flush(): void {
    const now = performance.now();
    if (this.inputBuf.length > 0) {
      const buf = this.inputBuf;
      this.inputBuf = [];
      for (let i = 0; i < buf.length; i += NET.maxHeroInputsPerMessage) {
        this.sendRaw([
          MsgType.heroInput,
          { inputs: buf.slice(i, i + NET.maxHeroInputsPerMessage), ack: this.lastTick },
        ]);
      }
      this.lastSend = now;
    } else if (now - this.lastSend >= NET.commanderAckMs) {
      this.sendRaw([MsgType.heroInput, { inputs: [], ack: this.lastTick }]);
      this.lastSend = now;
    }
  }

  private sendRaw(msg: ClientMsg): void {
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(encodeMsg(msg));
  }

  private onServer(bytes: Uint8Array): void {
    let msg: ServerMsg<SimEvent>;
    try {
      msg = decodeMsg<ServerMsg<SimEvent>>(bytes);
    } catch {
      return;
    }
    switch (msg[0]) {
      case MsgType.welcome:
        this.everWelcomed = true;
        this.attempt = 0;
        this.setStatus('open');
        this.startTimers();
        this.welcomeCb?.(msg[1]);
        this.welcomeCb = this.welcomeFail = null;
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
      case MsgType.pong:
        this.pingMs = Math.max(0, performance.now() - msg[1].t);
        break;
      case MsgType.matchEnd:
        this.matchEnds.emit(msg[1]);
        break;
      case MsgType.templates:
        this.templates.emit(msg[1]);
        break;
      case MsgType.cosmetics:
        this.cosmetics.emit(msg[1]);
        break;
      case MsgType.opponent:
        this.opponents.emit(msg[1]);
        break;
      case MsgType.error:
        if (FATAL.has(msg[1].code)) this.fatal(msg[1].code, msg[1].message);
        break;
      default:
        break;
    }
  }

  sendCommand(command: Command): Promise<CommandResult> {
    const cid = this.nextCid++;
    if (this.ws?.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ ok: false, reason: 'offline' });
    }
    return new Promise((resolve) => {
      this.pending.set(cid, resolve);
      this.sendRaw([MsgType.cmd, { cid, command }]);
    });
  }

  sendHeroInputs(inputs: HeroInput[]): void {
    if (inputs.length === 0) return;
    this.inputBuf.push(...inputs);
    // Never let a stalled link grow the buffer without bound.
    if (this.inputBuf.length > 120) this.inputBuf.splice(0, this.inputBuf.length - 120);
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
  onStatus(cb: (s: NetStatus) => void): Unsub {
    return this.statuses.add(cb);
  }
  onOpponent(cb: (p: { connected: boolean; graceSeconds: number }) => void): Unsub {
    return this.opponents.add(cb);
  }

  close(): void {
    this.closed = true;
    this.stopTimers();
    try {
      this.ws?.close(1000, 'client left');
    } catch {
      /* closed */
    }
    this.ws = null;
    for (const l of [
      this.snapshots,
      this.events,
      this.matchEnds,
      this.templates,
      this.cosmetics,
      this.opponents,
      this.statuses,
    ]) {
      (l as Listeners<unknown>).clear();
    }
    this.pending.clear();
  }
}

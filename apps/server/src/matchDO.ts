import { DurableObject } from 'cloudflare:workers';
import {
  MsgType,
  NET,
  PROTOCOL_VERSION,
  SnapshotBuilder,
  checkHello,
  decodeMsg,
  encodeMsg,
  encodeSnapshot,
  RANKED,
  type BotLevel,
  type ClientMsg,
  type EntityId,
  type Command,
  type ErrorCode,
  type HeroInput,
  type PlayerIdx,
  type RoomState,
  type WaveTemplate,
  type RoomStatus,
  type ServerMsg,
} from '@siege/shared';
import {
  TICK_DT,
  createBotFactory,
  createMatch,
  filterEventsFor,
  type Match,
  type SimEvent,
} from '@siege/sim';
import type { Env } from './env';
import { RateLimiter, type LimitedType } from './rateLimit';
import { authenticate } from './auth';
import {
  fetchEquipped,
  progressOf,
  recordMatch,
  type RecordMatchPayload,
  type RecordedPlayer,
} from './db';
import type { EquippedPair, MapDocument } from '@siege/shared';
import type { EquippedSet } from '@siege/shared/catalog';

/** Stored once by `/init` (survives eviction of the object). */
export interface MatchConfigStored {
  kind: 'room' | 'bot' | 'ranked';
  /** Ranked: the two user ids, index = player index. */
  players?: [string, string];
  code: string;
  seed: number;
  /** Player index of the first attacker; undefined = seeded coin flip. */
  firstAttacker?: PlayerIdx;
  difficulty?: BotLevel;
  tutorial?: boolean;
  /** Map to play: official id (`blackforest`) or a workshop map row id with its document. */
  mapId?: string;
  mapDoc?: MapDocument;
  mapVersion?: number;
  createdAt: number;
  state: RoomState;
}

interface Slot {
  guestId: string | null;
  /** Supabase user id of the human in this slot (null = guest or empty). */
  userId: string | null;
  /** Equipped cosmetics, loaded once per user id (null = guest / not loaded). */
  equipped: EquippedSet | null;
  equippedFor: string | null;
  ws: WebSocket | null;
  builder: SnapshotBuilder;
  visible: Set<EntityId>;
  cmdQueue: { cid: number; command: Command }[];
  limiter: RateLimiter;
  lastAck: number;
  /** Grace timer (§5.12) while the human is away during a running match. */
  graceTimer: ReturnType<typeof setTimeout> | null;
  /** The human's wave templates while the autopilot bot (which saves its own) plays. */
  templateBackup: (WaveTemplate | null)[] | null;
}

interface Conn {
  ws: WebSocket;
  guestId: string;
  userId: string | null;
  slot: PlayerIdx | -1;
  limiter: RateLimiter;
  helloTimer: ReturnType<typeof setTimeout> | null;
}

const OPEN = 1;
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function sanitizeInputs(raw: unknown): HeroInput[] {
  if (!Array.isArray(raw)) return [];
  const out: HeroInput[] = [];
  for (const r of raw.slice(0, NET.maxHeroInputsPerMessage)) {
    if (typeof r !== 'object' || r === null) continue;
    const i = r as HeroInput;
    if (![i.seq, i.dt, i.moveX, i.moveZ, i.yaw, i.pitch, i.buttons].every(num)) continue;
    out.push(i);
  }
  return out;
}

/**
 * One authoritative match (TECH_PLAN §9.2): the sim at 20 Hz, per-player snapshots, command and
 * input queues, rate limits, reconnect with a grace period, and a clean shutdown (sockets closed
 * and the interval cleared) after the match ends or the last human left.
 */
export class MatchDO extends DurableObject<Env> {
  private cfg: MatchConfigStored | null = null;
  private match: Match | null = null;
  private slots: Slot[] = [this.newSlot(), this.newSlot()];
  private conns = new Set<Conn>();
  private interval: ReturnType<typeof setInterval> | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  private emptyTimer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private ended = false;
  private tickSum = 0;
  private tickMax = 0;
  private tickCount = 0;
  private totalTicks = 0;
  private totalMs = 0;
  private maxMs = 0;
  /** Never reset: whole-match tick stats for /status (P16-2). */
  private statTicks = 0;
  private statMs = 0;
  private statMax = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.cfg = (await ctx.storage.get<MatchConfigStored>('config')) ?? null;
    });
  }

  private newSlot(): Slot {
    return {
      guestId: null,
      userId: null,
      equipped: null,
      equippedFor: null,
      ws: null,
      builder: new SnapshotBuilder(),
      visible: new Set(),
      cmdQueue: [],
      limiter: new RateLimiter(),
      lastAck: 0,
      graceTimer: null,
      templateBackup: null,
    };
  }

  // ------------------------------------------------------------------ HTTP / upgrade

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/init' && request.method === 'POST') return this.init(request);
    if (url.pathname === '/status') return this.status();
    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') return this.upgrade(url);
    return json({ error: 'NOT_FOUND' }, 404);
  }

  private async init(request: Request): Promise<Response> {
    if (this.cfg) return json({ error: 'EXISTS' }, 409);
    const body = (await request.json()) as Omit<MatchConfigStored, 'createdAt' | 'state'>;
    this.cfg = { ...body, createdAt: Date.now(), state: 'WAITING' };
    await this.ctx.storage.put('config', this.cfg);
    const waitSec =
      this.cfg.kind === 'room'
        ? NET.roomExpirySeconds
        : this.cfg.kind === 'ranked'
          ? RANKED.matchConnectSeconds
          : NET.botMatchConnectSeconds;
    await this.ctx.storage.setAlarm(this.cfg.createdAt + waitSec * 1000);
    return json({ ok: true });
  }

  private status(): Response {
    if (!this.cfg) return json({ error: 'NOT_FOUND' }, 404);
    const body: RoomStatus = {
      code: this.cfg.code,
      state: this.cfg.state,
      players: this.slots.filter((s) => s.ws).length,
      firstAttacker: this.cfg.firstAttacker,
    };
    if (this.statTicks > 0) {
      body.tick = {
        n: this.statTicks,
        avgMs: +(this.statMs / this.statTicks).toFixed(3),
        maxMs: +this.statMax.toFixed(3),
      };
    }
    return json(body);
  }

  private async upgrade(url: URL): Promise<Response> {
    if (!this.cfg) return json({ error: 'NOT_FOUND' }, 404);
    if (this.cfg.state === 'ENDED') return json({ error: 'EXPIRED' }, 410);
    const token = url.searchParams.get('token');
    const id = await authenticate(token, this.env);
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    // The standard default is 'blob'; the protocol is binary msgpack.
    server.binaryType = 'arraybuffer';
    // An invalid token is answered with `error{AUTH}` on the open socket (§8.3); guests cannot
    // play ranked matches.
    if (!id || (this.cfg.kind === 'ranked' && !id.userId)) {
      this.send(server, [
        MsgType.error,
        { code: 'AUTH', message: id ? 'Login required' : 'Invalid token' },
      ]);
      server.close(4003, 'AUTH');
      return new Response(null, { status: 101, webSocket: client });
    }
    const conn: Conn = {
      ws: server,
      guestId: id.key,
      userId: id.userId,
      slot: -1,
      limiter: new RateLimiter(),
      helloTimer: null,
    };
    this.conns.add(conn);
    conn.helloTimer = setTimeout(() => {
      if (conn.slot === -1) this.fail(conn, 'BAD_REQUEST', 'No hello received');
    }, 10_000);
    server.addEventListener('message', (ev) => this.onMessage(conn, ev.data));
    server.addEventListener('close', () => this.onClose(conn));
    server.addEventListener('error', () => this.onClose(conn));
    return new Response(null, { status: 101, webSocket: client });
  }

  // ------------------------------------------------------------------ connections

  /** Tells the other human that player `idx` left (grace period starts) or came back. */
  private sendOpponent(idx: PlayerIdx, connected: boolean): void {
    const other = this.slots[idx === 0 ? 1 : 0];
    if (!other?.ws) return;
    this.send(other.ws, [
      MsgType.opponent,
      { connected, graceSeconds: NET.disconnectGraceSeconds },
    ]);
  }

  private send(ws: WebSocket | null, msg: ServerMsg<SimEvent>): void {
    if (ws && ws.readyState === OPEN) ws.send(encodeMsg(msg));
  }

  private fail(conn: Conn, code: ErrorCode, message: string, closeCode = 4000): void {
    this.send(conn.ws, [MsgType.error, { code, message }]);
    this.drop(conn, closeCode, code);
  }

  private drop(conn: Conn, code: number, reason: string): void {
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    this.conns.delete(conn);
    try {
      conn.ws.close(code, reason);
    } catch {
      /* already closed */
    }
    this.onClose(conn);
  }

  private attach(conn: Conn): void {
    const cfg = this.cfg!;
    const maxSlots = cfg.kind === 'bot' ? 1 : 2;
    let idx = this.slots.findIndex((s, i) => i < maxSlots && s.guestId === conn.guestId);
    if (cfg.kind === 'ranked') idx = cfg.players?.indexOf(conn.userId ?? '') ?? -1;
    else if (idx < 0) idx = this.slots.findIndex((s, i) => i < maxSlots && s.guestId === null);
    if (idx < 0) return this.fail(conn, 'FULL', 'This match is full');
    const slot = this.slots[idx]!;
    // Reconnect: the new socket takes over the slot (§9.2).
    const old = slot.ws;
    slot.ws = conn.ws;
    slot.guestId = conn.guestId;
    slot.userId = conn.userId;
    conn.slot = idx as PlayerIdx;
    slot.limiter = conn.limiter;
    slot.builder.reset();
    slot.visible = new Set();
    slot.cmdQueue = [];
    const wasAway = slot.graceTimer !== null;
    if (slot.graceTimer) clearTimeout(slot.graceTimer);
    slot.graceTimer = null;
    if (wasAway) this.sendOpponent(idx as PlayerIdx, true);
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = null;
    if (old && old !== conn.ws) {
      for (const c of this.conns) {
        if (c.ws === old) {
          this.conns.delete(c);
          break;
        }
      }
      try {
        old.close(4001, 'replaced');
      } catch {
        /* already closed */
      }
    }
    const m = this.ensureMatch();
    // Autopilot ends when the human is back (§5.12).
    if (this.started && !this.ended && m.controlledByBot(idx as PlayerIdx)) {
      m.setControlledByBot(idx as PlayerIdx, null);
      // The autopilot saved templates of its own: the human's come back.
      if (slot.templateBackup) m.world.waves.templates[idx as PlayerIdx] = slot.templateBackup;
      slot.templateBackup = null;
    }
    this.send(conn.ws, [
      MsgType.welcome,
      {
        playerIdx: idx as PlayerIdx,
        matchConfig: {
          seed: cfg.seed,
          firstAttacker: m.firstAttacker,
          bot: cfg.difficulty ?? null,
          equipped: this.equippedPair(),
        },
        mapId: m.cfg.mapId ?? 'blackforest',
        protocolVersion: PROTOCOL_VERSION,
        serverTime: Date.now(),
      },
    ]);
    // Wave templates live in the sim for the whole match: restore them on every (re)connect.
    this.sendTemplates(idx as PlayerIdx);
    void this.loadEquipped(idx as PlayerIdx);
    if (this.ended) this.sendMatchEnd(idx as PlayerIdx);
    this.maybeStart();
  }

  private equippedPair(): EquippedPair {
    return [this.slots[0]!.equipped, this.slots[1]!.equipped];
  }

  /** Loads the slot user's equipped cosmetics once and tells both players (§13). */
  private async loadEquipped(idx: PlayerIdx): Promise<void> {
    const slot = this.slots[idx]!;
    const uid = slot.userId;
    if (!uid || slot.equippedFor === uid) return;
    slot.equippedFor = uid;
    const eq = await fetchEquipped(this.env, uid);
    if (!eq || slot.userId !== uid) return;
    slot.equipped = eq;
    for (const s of this.slots) this.send(s.ws, [MsgType.cosmetics, this.equippedPair()]);
  }

  private ensureMatch(): Match {
    if (this.match) return this.match;
    const cfg = this.cfg!;
    this.match = createMatch({
      seed: cfg.seed,
      firstAttacker: cfg.firstAttacker,
      botFactory: createBotFactory(cfg.seed),
      mapId: cfg.mapId,
      mapDoc: cfg.mapDoc,
    });
    return this.match;
  }

  private connectedHumans(): number {
    return this.slots.filter((s) => s.ws && s.ws.readyState === OPEN).length;
  }

  private maybeStart(): void {
    const cfg = this.cfg!;
    if (this.started || this.ended) return;
    const need = cfg.kind === 'bot' ? 1 : 2;
    if (this.connectedHumans() < need) return;
    const m = this.ensureMatch();
    if (cfg.kind === 'bot') m.setControlledByBot(1, cfg.difficulty ?? 'medium');
    m.start();
    this.started = true;
    this.startedAt = Date.now();
    this.setState('PLAYING');
    this.interval = setInterval(this.step, TICK_DT * 1000);
  }

  private setState(state: RoomState): void {
    if (!this.cfg) return;
    this.cfg.state = state;
    void this.ctx.storage.put('config', this.cfg);
  }

  private onClose(conn: Conn): void {
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    this.conns.delete(conn);
    const idx = conn.slot;
    if (idx === -1) return;
    const slot = this.slots[idx]!;
    // Closed after another socket took over: nothing to do.
    if (slot.ws !== conn.ws) return;
    slot.ws = null;
    slot.cmdQueue = [];
    if (!this.started || this.ended) {
      this.armEmptyTimer();
      return;
    }
    const m = this.match!;
    // A bot match has one human: leaving starts the grace period like in a room.
    if (this.cfg!.kind !== 'bot' && !this.slots[0]!.ws && !this.slots[1]!.ws) {
      // Everybody is gone: no winner, no ELO change (§5.12).
      m.abort();
      this.armEmptyTimer();
      return;
    }
    // Autopilot (Easy bot) plays during the grace period; 30 s later the player loses.
    slot.templateBackup = structuredClone(m.world.waves.templates[idx]);
    m.setControlledByBot(idx, 'easy');
    this.sendOpponent(idx, false);
    slot.graceTimer = setTimeout(() => {
      slot.graceTimer = null;
      if (!slot.ws && this.match && !this.ended && this.match.phase !== 'MATCH_END') {
        this.match.forfeit(idx);
      }
    }, NET.disconnectGraceSeconds * 1000);
    this.armEmptyTimer();
  }

  /** 60 s after the last human left, sockets close and the interval stops (§9.2). */
  private armEmptyTimer(): void {
    if (this.connectedHumans() > 0 || this.emptyTimer || !this.started) return;
    this.emptyTimer = setTimeout(() => {
      this.emptyTimer = null;
      this.shutdown();
    }, NET.closeAfterEmptySeconds * 1000);
  }

  // ------------------------------------------------------------------ messages

  private onMessage(conn: Conn, data: unknown): void {
    if (!(data instanceof ArrayBuffer)) return;
    let msg: ClientMsg;
    try {
      msg = decodeMsg<ClientMsg>(new Uint8Array(data));
    } catch {
      return;
    }
    if (conn.slot === -1) {
      const err = checkHello(msg, PROTOCOL_VERSION);
      if (err) return this.fail(conn, err.code, err.message, err.code === 'VERSION' ? 4002 : 4000);
      if (conn.helloTimer) clearTimeout(conn.helloTimer);
      conn.helloTimer = null;
      this.attach(conn);
      return;
    }
    const player: PlayerIdx = conn.slot;
    const slot = this.slots[player]!;
    if (slot.ws !== conn.ws) return;
    const type = this.limitedType(msg[0]);
    if (type) {
      const verdict = conn.limiter.check(type, Date.now());
      if (verdict === 'kick') return this.fail(conn, 'RATE', 'Too many messages', 4003);
      if (verdict === 'drop') return;
    }
    const m = this.match;
    switch (msg[0]) {
      case MsgType.cmd: {
        const p = msg[1];
        if (!p || !num(p.cid) || typeof p.command !== 'object') return;
        if (slot.cmdQueue.length >= NET.maxQueuedCommands) {
          this.send(conn.ws, [MsgType.cmdResult, { cid: p.cid, ok: false, reason: 'busy' }]);
          return;
        }
        slot.cmdQueue.push({ cid: p.cid, command: p.command });
        break;
      }
      case MsgType.heroInput: {
        const p = msg[1];
        if (!p) return;
        if (num(p.ack)) slot.lastAck = p.ack;
        const inputs = sanitizeInputs(p.inputs);
        if (m && this.started && !this.ended && inputs.length > 0 && !m.controlledByBot(player)) {
          m.applyHeroInputs(player, inputs);
        }
        break;
      }
      case MsgType.ack:
        if (num(msg[1]?.tick)) slot.lastAck = msg[1].tick;
        break;
      case MsgType.ping:
        if (num(msg[1]?.t)) {
          this.send(conn.ws, [MsgType.pong, { t: msg[1].t, serverTime: Date.now() }]);
        }
        break;
      default:
        break;
    }
  }

  private limitedType(t: number): LimitedType | null {
    switch (t) {
      case MsgType.cmd:
        return 'cmd';
      case MsgType.heroInput:
        return 'heroInput';
      case MsgType.ping:
        return 'ping';
      case MsgType.ack:
        return 'ack';
      default:
        return null;
    }
  }

  private sendTemplates(idx: PlayerIdx): void {
    if (!this.match) return;
    const view = this.match.viewFor(idx);
    this.send(this.slots[idx]!.ws, [MsgType.templates, view.templates]);
  }

  // ------------------------------------------------------------------ tick loop

  private step = (): void => {
    const m = this.match;
    if (!m || this.ended) return;
    const t0 = performance.now();
    try {
      this.tick(m);
    } catch (err) {
      console.error('tick failed', err);
    }
    this.recordTickTime(performance.now() - t0);
    if (m.phase === 'MATCH_END' && !this.ended) this.finish(m);
  };

  private tick(m: Match): void {
    // 1. queued commands
    for (let i = 0; i < 2; i++) {
      const slot = this.slots[i]!;
      if (slot.cmdQueue.length === 0) continue;
      const queue = slot.cmdQueue;
      slot.cmdQueue = [];
      for (const q of queue) {
        const res = m.applyCommand(i as PlayerIdx, q.command);
        this.send(slot.ws, [MsgType.cmdResult, { cid: q.cid, ...res }]);
        if (res.ok && q.command.t === 'saveTemplate') this.sendTemplates(i as PlayerIdx);
      }
    }
    // 2. simulation (bots run every 2nd tick inside)
    m.step();
    // 3. per-player snapshots and filtered events
    const events = m.drainEvents();
    for (let i = 0; i < 2; i++) {
      const slot = this.slots[i]!;
      if (!slot.ws || slot.ws.readyState !== OPEN) continue;
      const view = m.viewFor(i as PlayerIdx);
      const prev = slot.visible;
      slot.visible = new Set(view.entities.map((e) => e.id));
      this.send(slot.ws, [MsgType.snapshot, encodeSnapshot(slot.builder.build(view))]);
      if (events.length > 0) {
        const mine = filterEventsFor(events, i as PlayerIdx, view.side, slot.visible, prev);
        if (mine.length > 0) this.send(slot.ws, [MsgType.events, mine]);
      }
    }
  }

  private recordTickTime(ms: number): void {
    this.tickSum += ms;
    this.totalMs += ms;
    this.statTicks++;
    this.statMs += ms;
    this.statMax = Math.max(this.statMax, ms);
    this.maxMs = Math.max(this.maxMs, ms);
    this.tickMax = Math.max(this.tickMax, ms);
    this.tickCount++;
    this.totalTicks++;
    if (this.tickCount < NET.tickWindow) return;
    const avg = this.tickSum / this.tickCount;
    if (avg > NET.tickWarnMs) {
      console.warn(
        `MatchDO tick avg ${avg.toFixed(2)} ms over ${this.tickCount} ticks (max ${this.tickMax.toFixed(2)})`,
      );
    }
    this.tickSum = 0;
    this.tickMax = 0;
    this.tickCount = 0;
  }

  private recorded: RecordedPlayer[] | null = null;

  private sendMatchEnd(idx: PlayerIdx): void {
    const r = this.match?.result;
    if (!r) return;
    const mine = this.recorded?.find((p) => p.idx === idx);
    this.send(this.slots[idx]!.ws, [
      MsgType.matchEnd,
      {
        winner: r.winner,
        reason: r.reason,
        score: r.score,
        rounds: r.rounds,
        eloDelta: this.cfg?.kind === 'ranked' ? mine?.eloDelta : undefined,
        elo: this.cfg?.kind === 'ranked' && mine ? [mine.eloBefore, mine.eloAfter] : undefined,
        xpGained: mine?.xp ?? 0,
        unlocks: mine?.unlocks ?? [],
        progress: progressOf(mine),
      },
    ]);
  }

  /** Builds the `record_match` payload; null when nothing is persisted (guests only, aborted). */
  private recordPayload(m: Match): RecordMatchPayload | null {
    const r = m.result;
    const cfg = this.cfg!;
    if (!r || r.winner === null) return null;
    const users: [string | null, string | null] = [
      this.slots[0]!.userId,
      cfg.kind === 'bot' ? null : this.slots[1]!.userId,
    ];
    if (!users[0] && !users[1]) return null;
    return {
      matchId: this.recordId,
      mode:
        cfg.kind === 'ranked'
          ? 'ranked'
          : cfg.kind === 'room'
            ? 'private'
            : cfg.tutorial
              ? 'tutorial'
              : 'bot',
      botDifficulty: cfg.kind === 'bot' ? cfg.difficulty : undefined,
      p0: users[0],
      p1: users[1],
      winner: r.winner,
      score: r.score,
      heroPicks: [m.heroPick[0], m.heroPick[1]],
      rounds: r.rounds,
      startedAt: new Date(this.startedAt).toISOString(),
      endedAt: new Date().toISOString(),
    };
  }

  private recordId: string = crypto.randomUUID();
  private startedAt = Date.now();

  /** Persists the result (3 attempts, 2 s apart, §9.2), then tells both players. */
  private async persistAndNotify(m: Match): Promise<void> {
    const payload = this.recordPayload(m);
    if (payload) {
      for (let attempt = 1; attempt <= RANKED.persistAttempts && !this.recorded; attempt++) {
        try {
          this.recorded = await recordMatch(this.env, payload);
        } catch (err) {
          console.error(`record_match attempt ${attempt} failed`, err);
          if (attempt < RANKED.persistAttempts) {
            await new Promise((r) => setTimeout(r, RANKED.persistBackoffMs));
          }
        }
      }
    }
    for (let i = 0; i < 2; i++) this.sendMatchEnd(i as PlayerIdx);
    this.closeTimer = setTimeout(() => this.shutdown(), NET.closeAfterMatchEndSeconds * 1000);
  }

  /** MATCH_END: persist, tell both players, then close everything after 10 s (§9.2). */
  private finish(m: Match): void {
    this.ended = true;
    this.setState('ENDED');
    for (const s of this.slots) if (s.graceTimer) clearTimeout(s.graceTimer);
    this.logSummary(`match end: ${m.result?.reason}`);
    void this.persistAndNotify(m);
  }

  private logSummary(what: string): void {
    if (this.totalTicks === 0) return;
    const avg = (this.totalMs / this.totalTicks).toFixed(2);
    console.log(
      `${what} after ${this.totalTicks} ticks, tick avg ${avg} ms, max ${this.maxMs.toFixed(2)} ms`,
    );
    this.totalTicks = 0;
  }

  /** Stops the tick loop and closes every socket. Safe to call more than once. */
  private shutdown(): void {
    this.logSummary('shutdown');
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
    for (const t of [this.closeTimer, this.emptyTimer]) if (t) clearTimeout(t);
    this.closeTimer = this.emptyTimer = null;
    for (const s of this.slots) {
      if (s.graceTimer) clearTimeout(s.graceTimer);
      s.graceTimer = null;
    }
    this.ended = true;
    if (this.cfg && this.cfg.state !== 'ENDED') this.setState('ENDED');
    for (const c of [...this.conns]) {
      if (c.helloTimer) clearTimeout(c.helloTimer);
      try {
        c.ws.close(1000, 'match over');
      } catch {
        /* already closed */
      }
    }
    this.conns.clear();
    for (const s of this.slots) s.ws = null;
  }

  /** Room / bot-match expiry: nobody (else) joined in time. */
  override async alarm(): Promise<void> {
    if (this.started || this.ended) return;
    this.shutdown();
  }
}

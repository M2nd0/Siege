import { DurableObject } from 'cloudflare:workers';
import {
  MsgType,
  PROTOCOL_VERSION,
  RANKED,
  checkHello,
  decodeMsg,
  encodeMsg,
  pickPairs,
  type ErrorCode,
  type ServerMsg,
} from '@siege/shared';
import { authenticate } from './auth';
import { fetchRating } from './db';
import type { Env } from './env';

interface Entry {
  id: string;
  elo: number;
  joinedAt: number;
  ws: WebSocket;
  botOffered: boolean;
}

const OPEN = 1;

/**
 * Singleton ranked matchmaking queue (TECH_PLAN §9.4). Logged-in users only. The loop runs every
 * second while somebody waits; when the queue is empty the interval is cleared.
 */
export class MatchmakerDO extends DurableObject<Env> {
  private queue = new Map<string, Entry>();
  private timer: ReturnType<typeof setInterval> | null = null;

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }
    const token = new URL(request.url).searchParams.get('token');
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    server.binaryType = 'arraybuffer';
    void this.handshake(server, token);
    return new Response(null, { status: 101, webSocket: client });
  }

  private send(ws: WebSocket, msg: ServerMsg): void {
    if (ws.readyState === OPEN) ws.send(encodeMsg(msg));
  }

  private reject(ws: WebSocket, code: ErrorCode, message: string): void {
    this.send(ws, [MsgType.error, { code, message }]);
    try {
      ws.close(4003, code);
    } catch {
      /* closed */
    }
  }

  private async handshake(ws: WebSocket, token: string | null): Promise<void> {
    // Messages that arrive while the token is being verified wait for the result.
    let first: ((data: unknown) => void) | null = null;
    const hello = new Promise<unknown>((resolve) => (first = resolve));
    ws.addEventListener('message', (ev) => first?.(ev.data), { once: true });
    const id = await authenticate(token, this.env);
    if (!id || !id.userId) {
      return this.reject(ws, 'AUTH', id ? 'Quick match needs a login' : 'Invalid token');
    }
    let data: unknown;
    try {
      data = await Promise.race([
        hello,
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 10_000)),
      ]);
      const msg = decodeMsg<never>(new Uint8Array(data as ArrayBuffer)) as unknown;
      const bad = checkHello(msg, PROTOCOL_VERSION);
      if (bad) return this.reject(ws, bad.code, bad.message);
    } catch {
      return this.reject(ws, 'BAD_REQUEST', 'No hello received');
    }
    let rating: Awaited<ReturnType<typeof fetchRating>>;
    try {
      rating = await fetchRating(this.env, id.userId);
    } catch (e) {
      console.error('matchmaker: fetchRating failed', e);
      return this.reject(ws, 'BAD_REQUEST', 'Server not configured (database access)');
    }
    if (!rating) return this.reject(ws, 'NOT_FOUND', 'No profile');
    const old = this.queue.get(id.userId);
    if (old) {
      this.queue.delete(id.userId);
      try {
        old.ws.close(4001, 'replaced');
      } catch {
        /* closed */
      }
    }
    const entry: Entry = {
      id: id.userId,
      elo: rating.elo,
      joinedAt: Date.now(),
      ws,
      botOffered: false,
    };
    this.queue.set(entry.id, entry);
    const leave = (): void => {
      if (this.queue.get(entry.id) === entry) this.queue.delete(entry.id);
    };
    ws.addEventListener('close', leave);
    ws.addEventListener('error', leave);
    this.send(ws, [MsgType.queued, { elo: entry.elo }]);
    this.ensureLoop();
  }

  private ensureLoop(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.step(), RANKED.matchmakerTickMs);
  }

  private async step(): Promise<void> {
    const now = Date.now();
    for (const [id, e] of this.queue) {
      if (e.ws.readyState !== OPEN) this.queue.delete(id);
    }
    for (const [a, b] of pickPairs([...this.queue.values()], now)) {
      const ea = this.queue.get(a.id)!;
      const eb = this.queue.get(b.id)!;
      this.queue.delete(a.id);
      this.queue.delete(b.id);
      const matchId = crypto.randomUUID();
      const stub = this.env.MATCH.get(this.env.MATCH.idFromName(matchId));
      const res = await stub.fetch('https://match/init', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'ranked',
          code: matchId,
          seed: crypto.getRandomValues(new Uint32Array(1))[0]! % 2 ** 31,
          players: [ea.id, eb.id],
        }),
      });
      if (!res.ok) {
        this.queue.set(ea.id, ea);
        this.queue.set(eb.id, eb);
        continue;
      }
      for (const e of [ea, eb]) this.send(e.ws, [MsgType.matchFound, { matchId }]);
    }
    for (const e of this.queue.values()) {
      if (!e.botOffered && now - e.joinedAt >= RANKED.offerBotSeconds * 1000) {
        e.botOffered = true;
        this.send(e.ws, [MsgType.offerBot, {}]);
      }
    }
    if (this.queue.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

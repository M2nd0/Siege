// Online smoke / integration test against a running server (TECH_PLAN P9-2, P9-4..P9-7):
//   pnpm net:smoke                         # wrangler dev on http://localhost:8787
//   pnpm net:smoke --base=https://siege.mendo-univesal.workers.dev
//   pnpm net:smoke --quick                 # skip the 30 s disconnect-loss scenario
// Plays real matches over WebSockets: private room with two guests, reconnect after 10 s with
// the saved wave templates restored, surrender flow to MATCH_END with the sockets closing,
// the 30 s loss, a bot match, rate limiting, version mismatch and a full room.
import {
  MsgType,
  PROTOCOL_VERSION,
  decodeMsg,
  decodeSnapshot,
  encodeMsg,
  type ClientMsg,
  type ServerMsg,
  type Snapshot,
  type WaveTemplate,
} from '../packages/shared/src/index';

const arg = (name: string): string | undefined =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const base = (arg('base') ?? 'http://localhost:8787').replace(/\/$/, '');
const quick = process.argv.includes('--quick');
const wsBase = base.replace(/^http/, 'ws');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const check = (name: string, ok: boolean, detail = ''): void => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

class Client {
  ws!: WebSocket;
  msgs: ServerMsg[] = [];
  snaps: Snapshot[] = [];
  snapBytes: number[] = [];
  closed: { code: number } | null = null;
  lastSnap: Snapshot | null = null;
  templates: (WaveTemplate | null)[] | null = null;
  constructor(
    readonly id: string,
    readonly guest: string,
  ) {}

  async open(version = PROTOCOL_VERSION): Promise<void> {
    this.closed = null;
    this.ws = new WebSocket(`${wsBase}/ws/match/${this.id}?token=guest:${this.guest}`);
    this.ws.binaryType = 'arraybuffer';
    this.ws.onmessage = (ev) => {
      const bytes = new Uint8Array(ev.data as ArrayBuffer);
      const m = decodeMsg<ServerMsg>(bytes);
      if (m[0] === MsgType.snapshot) {
        const s = decodeSnapshot(new Uint8Array(m[1]));
        this.snaps.push(s);
        this.lastSnap = s;
        this.snapBytes.push(bytes.length);
      } else if (m[0] === MsgType.templates) this.templates = m[1];
      this.msgs.push(m);
    };
    this.ws.onclose = (ev) => (this.closed = { code: ev.code });
    await new Promise<void>((res, rej) => {
      this.ws.onopen = () => res();
      this.ws.addEventListener('error', () => rej(new Error('socket error')), { once: true });
    });
    this.send([MsgType.hello, { protocolVersion: version, clientBuild: 'smoke' }]);
  }

  send(m: ClientMsg): void {
    this.ws.send(encodeMsg(m));
  }

  async until<T>(
    fn: () => T | null | false | undefined,
    ms = 15_000,
    what = 'condition',
  ): Promise<T> {
    const t0 = Date.now();
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() - t0 > ms)
        throw new Error(
          `timeout waiting for ${what} (${this.msgs.length} msgs, closed=${this.closed?.code ?? 'no'}, ${this.id})`,
        );
      await sleep(25);
    }
  }

  welcome = (): ServerMsg | undefined => this.msgs.find((m) => m[0] === MsgType.welcome);
  error = (): { code: string } | undefined => {
    const m = this.msgs.find((x) => x[0] === MsgType.error);
    return m && m[0] === MsgType.error ? m[1] : undefined;
  };
  phase = (): string | undefined => this.lastSnap?.phase;
  matchEnd = (): ServerMsg | undefined => this.msgs.find((m) => m[0] === MsgType.matchEnd);

  async cmd(command: object): Promise<{ ok: boolean; reason?: string }> {
    const cid = Math.floor(Math.random() * 1e9);
    this.send([MsgType.cmd, { cid, command: command as never }]);
    const r = await this.until(
      () => this.msgs.find((m) => m[0] === MsgType.cmdResult && m[1].cid === cid),
      5000,
      'cmdResult',
    );
    return r[0] === MsgType.cmdResult ? r[1] : { ok: false };
  }

  leave(): void {
    try {
      this.ws.close();
    } catch {
      /* closed */
    }
  }
}

const uuid = (): string => crypto.randomUUID();

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${base}${path}`, { method: 'POST', body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path} → ${r.status}`);
  return (await r.json()) as T;
}

async function newRoom(first: 'creator' | 'joiner' | 'random'): Promise<string> {
  return (await post<{ code: string }>('/api/room', { firstAttacker: first })).code;
}

async function roomState(code: string): Promise<string> {
  const r = await fetch(`${base}/api/room/${code}`);
  return r.ok ? ((await r.json()) as { state: string }).state : String(r.status);
}

const TEMPLATE: WaveTemplate = { units: { swordsman: 3, archer: 2 }, route: 'R1', target: 'core' };

async function health(): Promise<void> {
  const r = await fetch(`${base}/api/health`);
  const j = (await r.json()) as { ok: boolean; build: string };
  check('GET /api/health', r.ok && j.ok === true, `build ${j.build}`);
}

async function version(): Promise<void> {
  const code = await newRoom('creator');
  const c = new Client(code, uuid());
  await c.open(PROTOCOL_VERSION - 1);
  await c.until(() => c.error(), 5000, 'error');
  check('version mismatch → error VERSION and close', c.error()?.code === 'VERSION');
  await c.until(() => c.closed, 5000, 'close');
}

async function roomFlow(): Promise<void> {
  const code = await newRoom('creator');
  const a = new Client(code, uuid());
  const b = new Client(code.toLowerCase(), uuid());
  check('new room is WAITING', (await roomState(code)) === 'WAITING');
  await a.open();
  await a.until(() => a.welcome(), 5000, 'welcome A');
  await sleep(500);
  check('no snapshots before the joiner connects', a.snaps.length === 0);
  await b.open();
  await b.until(() => b.welcome(), 5000, 'welcome B');
  const wa = a.welcome();
  const wb = b.welcome();
  check(
    'creator is player 0, joiner player 1',
    wa?.[0] === MsgType.welcome &&
      wa[1].playerIdx === 0 &&
      wb?.[0] === MsgType.welcome &&
      wb[1].playerIdx === 1,
  );
  await a.until(() => a.phase() === 'PREP', 5000, 'PREP');
  check('room is PLAYING', (await roomState(code)) === 'PLAYING');
  check('creator attacks first (firstAttacker=creator)', a.lastSnap?.sides[0] === 'ATT');

  // A third guest is refused.
  const c = new Client(code, uuid());
  await c.open();
  await c.until(() => c.error(), 5000, 'FULL');
  check('third client → FULL', c.error()?.code === 'FULL');

  // Wave template persists on the server and is restored on reconnect.
  const saved = await a.cmd({ t: 'saveTemplate', slot: 0, template: TEMPLATE });
  check('saveTemplate accepted', saved.ok, saved.reason);
  await a.until(() => a.templates?.[0], 5000, 'templates after save');
  const tickBefore = a.lastSnap!.tick;
  a.leave();
  console.log('      A away for 10 s (autopilot plays) …');
  await sleep(10_000);
  const a2 = new Client(code, a.guest);
  await a2.open();
  await a2.until(() => a2.welcome(), 5000, 'welcome after reconnect');
  const w2 = a2.welcome();
  check('reconnect takes over the same slot', w2?.[0] === MsgType.welcome && w2[1].playerIdx === 0);
  await a2.until(() => a2.snaps.length > 0, 5000, 'first snapshot');
  const first = a2.snaps[0]!;
  check('first snapshot after reconnect has the full fog grid', first.fogFull === true);
  check(
    'match kept running during the absence',
    first.tick > tickBefore + 150,
    `${first.tick - tickBefore} ticks`,
  );
  await a2.until(() => a2.templates, 5000, 'templates after reconnect');
  const t0 = a2.templates?.[0];
  check(
    'wave templates restored on reconnect',
    !!t0 && t0.units.swordsman === 3 && t0.units.archer === 2 && t0.route === 'R1',
  );

  // Snapshot rate and size.
  const n0 = a2.snaps.length;
  await sleep(3000);
  const rate = (a2.snaps.length - n0) / 3;
  check('snapshot rate ≈ 20 Hz', rate > 15 && rate < 25, `${rate.toFixed(1)}/s`);
  const bytes = a2.snapBytes.slice(1);
  const avg = bytes.reduce((s, x) => s + x, 0) / Math.max(1, bytes.length);
  console.log(`      snapshot bytes: avg ${avg.toFixed(0)}, max ${Math.max(...bytes)}`);

  // Round 1: ready → countdown → battle → surrender round → round 2 → surrender match.
  await a2.cmd({ t: 'ready' });
  await b.cmd({ t: 'ready' });
  await a2.until(() => a2.phase() === 'BATTLE', 15_000, 'BATTLE');
  check('both ready → BATTLE', true);
  const sr = await a2.cmd({ t: 'surrenderRound' });
  check('surrenderRound in BATTLE', sr.ok, sr.reason);
  await b.until(() => b.phase() === 'ROUND_END', 10_000, 'ROUND_END');
  await b.until(() => b.lastSnap?.round === 2, 20_000, 'round 2');
  const sm = await b.cmd({ t: 'surrenderMatch' });
  check('surrenderMatch from round 2', sm.ok, sm.reason);
  await a2.until(() => a2.matchEnd(), 10_000, 'matchEnd A');
  const me = a2.matchEnd();
  check(
    'matchEnd delivered, opponent wins',
    me?.[0] === MsgType.matchEnd && me[1].winner === 0 && me[1].reason === 'surrender',
  );
  const t1 = Date.now();
  await Promise.all([
    a2.until(() => a2.closed, 15_000, 'close A'),
    b.until(() => b.closed, 15_000, 'close B'),
  ]);
  const dt = (Date.now() - t1) / 1000;
  check('sockets closed ≤ 10 s after match end', dt <= 11, `${dt.toFixed(1)} s`);
  check('room is ENDED', (await roomState(code)) === 'ENDED');
  a2.leave();
}

async function lossAfterGrace(): Promise<void> {
  const code = await newRoom('random');
  const a = new Client(code, uuid());
  const b = new Client(code, uuid());
  await a.open();
  await b.open();
  await b.until(() => b.phase() === 'PREP', 8000, 'PREP');
  a.leave();
  const t0 = Date.now();
  await b.until(() => b.matchEnd(), 40_000, 'matchEnd by disconnect');
  const s = (Date.now() - t0) / 1000;
  const me = b.matchEnd();
  check(
    'no reconnect within 30 s → loss',
    me?.[0] === MsgType.matchEnd && me[1].reason === 'disconnect' && me[1].winner === 1,
    `${s.toFixed(1)} s`,
  );
  check('loss came after the 30 s grace period', s >= 29, `${s.toFixed(1)} s`);
  b.leave();
}

async function botMatch(): Promise<void> {
  const { matchId } = await post<{ matchId: string }>('/api/bot-match', { difficulty: 'easy' });
  const a = new Client(matchId, uuid());
  await a.open();
  await a.until(() => a.phase() === 'PREP', 8000, 'PREP');
  check('bot match starts with one human', true);
  await a.cmd({ t: 'ready' });
  await a.until(() => a.phase() === 'BATTLE', 70_000, 'BATTLE');
  await sleep(3000);
  check(
    'bot match runs on the server (entities in snapshots)',
    (a.lastSnap?.entities.length ?? 0) > 20,
  );
  const bytes = a.snapBytes.slice(-40);
  const ents = a.lastSnap?.entities.length ?? 0;
  console.log(
    `      bot battle snapshots: ${ents} entities, avg ${Math.round(bytes.reduce((x, y) => x + y, 0) / bytes.length)} B, max ${Math.max(...bytes)} B`,
  );
  a.leave();
}

async function rateLimit(): Promise<void> {
  const code = await newRoom('random');
  const a = new Client(code, uuid());
  await a.open();
  await a.until(() => a.welcome(), 5000, 'welcome');
  const t0 = Date.now();
  while (!a.closed && Date.now() - t0 < 12_000) {
    for (let i = 0; i < 4; i++) a.send([MsgType.ping, { t: 1 }]);
    await sleep(100);
  }
  const pongs = a.msgs.filter((m) => m[0] === MsgType.pong).length;
  check(
    'ping flood is limited, then the client is kicked',
    a.closed !== null && a.error()?.code === 'RATE',
    `${pongs} pongs`,
  );
}

async function main(): Promise<void> {
  console.log(`net smoke test against ${base}`);
  await health();
  await version();
  const jobs = [roomFlow(), botMatch(), rateLimit()];
  if (!quick) jobs.push(lossAfterGrace());
  const results = await Promise.allSettled(jobs);
  for (const r of results) {
    if (r.status === 'rejected') {
      failures++;
      console.log(
        `FAIL  scenario threw — ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`,
      );
    }
  }
  console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();

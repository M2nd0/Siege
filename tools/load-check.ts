// Server load check (TECH_PLAN P16-2, Free-plan override: 3 matches instead of 10):
//   pnpm load:check --base=https://siege.mendo-univesal.workers.dev [--matches=3] [--difficulty=hard]
// Starts N concurrent online bot matches. Each has one scripted guest that behaves like an idle
// commander-mode client (hello, ping every 2 s, ack every 200 ms, Ready in PREP) until MATCH_END.
// Reports the server tick time from GET /api/room/:id (whole-match average and max) and the
// requests one match costs against the Free-plan daily limits.
import {
  MsgType,
  NET,
  PROTOCOL_VERSION,
  decodeMsg,
  decodeSnapshot,
  encodeMsg,
  type ClientMsg,
  type RoomStatus,
  type ServerMsg,
} from '../packages/shared/src/index';

const arg = (name: string): string | undefined =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const base = (arg('base') ?? 'http://localhost:8787').replace(/\/$/, '');
const matches = Number(arg('matches') ?? 3);
const difficulty = arg('difficulty') ?? 'hard';
const maxMinutes = Number(arg('minutes') ?? 60);
const wsBase = base.replace(/^http/, 'ws');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Free plan: 100 000 Worker/DO requests per day; incoming WebSocket messages bill 20:1. */
const FREE_DAILY_REQUESTS = 100_000;
const WS_MSGS_PER_REQUEST = 20;

interface Result {
  id: string;
  ok: boolean;
  reason: string;
  minutes: number;
  rounds: number;
  httpRequests: number;
  wsUpgrades: number;
  wsSent: number;
  snapshots: number;
  tick?: RoomStatus['tick'];
}

async function runOne(n: number): Promise<Result> {
  const t0 = Date.now();
  let httpRequests = 0;
  const r = await fetch(`${base}/api/bot-match`, {
    method: 'POST',
    body: JSON.stringify({ difficulty }),
  });
  httpRequests++;
  if (!r.ok) throw new Error(`bot-match → ${r.status}`);
  const { matchId } = (await r.json()) as { matchId: string };
  const res: Result = {
    id: matchId,
    ok: false,
    reason: '',
    minutes: 0,
    rounds: 0,
    httpRequests,
    wsUpgrades: 1,
    wsSent: 0,
    snapshots: 0,
  };
  const ws = new WebSocket(`${wsBase}/ws/match/${matchId}?token=guest:${crypto.randomUUID()}`);
  ws.binaryType = 'arraybuffer';
  const send = (m: ClientMsg): void => {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(encodeMsg(m));
    res.wsSent++;
  };
  let lastTick = 0;
  let phase = '';
  let readyRound = -1;
  let ended = false;
  let closed = false;
  ws.onmessage = (ev) => {
    const m = decodeMsg<ServerMsg>(new Uint8Array(ev.data as ArrayBuffer));
    if (m[0] === MsgType.snapshot) {
      const s = decodeSnapshot(new Uint8Array(m[1]));
      res.snapshots++;
      lastTick = s.tick;
      phase = s.phase;
      res.rounds = Math.max(res.rounds, s.round);
      if (phase === 'PREP' && readyRound !== s.round) {
        readyRound = s.round;
        send([MsgType.cmd, { cid: s.round, command: { t: 'ready' } }]);
      }
    } else if (m[0] === MsgType.matchEnd) {
      ended = true;
      res.reason = String(m[1].reason);
    }
  };
  ws.onclose = () => (closed = true);
  await new Promise<void>((ok, fail) => {
    ws.onopen = () => ok();
    ws.addEventListener('error', () => fail(new Error('socket error')), { once: true });
  });
  send([MsgType.hello, { protocolVersion: PROTOCOL_VERSION, clientBuild: 'load-check' }]);
  const ack = setInterval(
    () => send([MsgType.heroInput, { inputs: [], ack: lastTick }]),
    NET.commanderAckMs,
  );
  const ping = setInterval(() => send([MsgType.ping, { t: Date.now() }]), NET.pingMs);
  let lastLog = Date.now();
  while (!ended && !closed && Date.now() - t0 < maxMinutes * 60_000) {
    await sleep(1000);
    if (Date.now() - lastLog > 60_000) {
      lastLog = Date.now();
      console.log(`  match ${n}: ${phase} round ${res.rounds}, ${res.wsSent} msgs sent`);
    }
  }
  clearInterval(ack);
  clearInterval(ping);
  // Tick stats before the DO shuts down (it closes 10 s after MATCH_END).
  const st = await fetch(`${base}/api/room/${matchId}`);
  res.httpRequests++;
  if (st.ok) res.tick = ((await st.json()) as RoomStatus).tick;
  ws.close();
  res.ok = ended;
  res.minutes = (Date.now() - t0) / 60_000;
  return res;
}

async function main(): Promise<void> {
  console.log(`load check: ${matches} concurrent ${difficulty} bot matches on ${base}`);
  const results = await Promise.all(
    Array.from({ length: matches }, (_, i) =>
      sleep(i * 500).then(() =>
        runOne(i + 1).catch((e: unknown): Result => ({
          id: '-',
          ok: false,
          reason: String(e),
          minutes: 0,
          rounds: 0,
          httpRequests: 0,
          wsUpgrades: 0,
          wsSent: 0,
          snapshots: 0,
        })),
      ),
    ),
  );
  let fail = 0;
  for (const [i, r] of results.entries()) {
    const billable = r.httpRequests + r.wsUpgrades + r.wsSent / WS_MSGS_PER_REQUEST;
    // Hero mode sends every 50 ms instead of 200 ms: 4× the messages (worst case).
    const worst = r.httpRequests + r.wsUpgrades + (r.wsSent * 4) / WS_MSGS_PER_REQUEST;
    console.log(
      `match ${i + 1} ${r.id}: ${r.ok ? 'MATCH_END' : 'NOT ENDED'} (${r.reason}) after ${r.minutes.toFixed(1)} min, ${r.rounds} rounds; ` +
        `tick avg ${r.tick?.avgMs ?? '?'} ms, max ${r.tick?.maxMs ?? '?'} ms over ${r.tick?.n ?? '?'} ticks; ` +
        `snapshots ${r.snapshots} (${(r.snapshots / Math.max(1, r.minutes * 60)).toFixed(1)}/s); ` +
        `requests: ${r.httpRequests} HTTP + ${r.wsUpgrades} WS + ${r.wsSent} msgs/20 = ${billable.toFixed(0)} ` +
        `(${((billable / FREE_DAILY_REQUESTS) * 100).toFixed(2)} % of the daily limit; all-hero-mode worst case ${((worst / FREE_DAILY_REQUESTS) * 100).toFixed(2)} %)`,
    );
    const pass = r.ok && (r.tick?.avgMs ?? Infinity) <= NET.tickWarnMs && billable < 2000;
    if (!pass) fail++;
  }
  console.log(fail === 0 ? 'PASS' : `FAIL (${fail} matches)`);
  process.exit(fail === 0 ? 0 : 1);
}

void main();

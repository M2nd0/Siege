// Ranked matchmaking integration test (TECH_PLAN P10-3/4/5) against a running server with
// Supabase secrets (`apps/server/.dev.vars` for wrangler dev). Creates two throw-away users.
//   pnpm mm:smoke [--base=http://localhost:8787]
import { randomUUID } from 'node:crypto';
import {
  MsgType,
  PROTOCOL_VERSION,
  decodeMsg,
  encodeMsg,
  type ClientMsg,
  type ServerMsg,
} from '../packages/shared/src/index';

const arg = (n: string): string | undefined =>
  process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const base = (arg('base') ?? 'http://localhost:8787').replace(/\/$/, '');
const wsBase = base.replace(/^http/, 'ws');
const URL_ = process.env.SUPABASE_URL ?? 'https://figzgsknjaygzcpaudzd.supabase.co';
const PUB =
  process.env.SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_6qyb_LwO7tRFI-AYrZiMYw_6Of7cllM';
const SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name: string, ok: boolean, d = ''): void => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${d ? ` — ${d}` : ''}`);
};

class Sock {
  msgs: ServerMsg[] = [];
  closed: number | null = null;
  ws!: WebSocket;
  async open(url: string, hello = true): Promise<this> {
    this.ws = new WebSocket(url);
    this.ws.binaryType = 'arraybuffer';
    this.ws.onmessage = (e) =>
      this.msgs.push(decodeMsg<ServerMsg>(new Uint8Array(e.data as ArrayBuffer)));
    this.ws.onclose = (e) => (this.closed = e.code);
    await new Promise<void>((res, rej) => {
      this.ws.onopen = () => res();
      this.ws.onerror = () => rej(new Error('socket error'));
    });
    if (hello)
      this.send([MsgType.hello, { protocolVersion: PROTOCOL_VERSION, clientBuild: 'smoke' }]);
    return this;
  }
  send(m: ClientMsg): void {
    this.ws.send(encodeMsg(m));
  }
  find<T extends number>(type: T): Extract<ServerMsg, [T, unknown]> | undefined {
    return this.msgs.find((m) => m[0] === type) as never;
  }
  async until<T>(fn: () => T | undefined | false | null, ms = 15_000, what = ''): Promise<T> {
    const t0 = Date.now();
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`timeout: ${what}`);
      await sleep(50);
    }
  }
  phase(): string | undefined {
    return undefined;
  }
}

const admin = (p: string, init: RequestInit = {}): Promise<Response> =>
  fetch(`${URL_}${p}`, {
    ...init,
    headers: { apikey: SECRET, 'content-type': 'application/json', ...(init.headers as object) },
  });
async function user(n: string): Promise<{ id: string; jwt: string }> {
  const email = `mmtest+${Date.now()}${n}@example.com`;
  const password = `pw-${randomUUID()}`;
  const c = (await (
    await admin('/auth/v1/admin/users', {
      method: 'POST',
      body: JSON.stringify({ email, password, email_confirm: true }),
    })
  ).json()) as { id: string };
  const t = (await (
    await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: PUB, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
  ).json()) as { access_token: string };
  return { id: c.id, jwt: t.access_token };
}
const elo = async (id: string): Promise<number> =>
  (
    (await (await admin(`/rest/v1/profiles?id=eq.${id}&select=elo`)).json()) as { elo: number }[]
  )[0]!.elo;

const A = await user('a');
const B = await user('b');
const matchIds: string[] = [];
try {
  // P10-3: invalid token and guests are rejected from /ws/mm with error{AUTH}.
  const bad = await new Sock().open(`${wsBase}/ws/mm?token=garbage`, false);
  await bad.until(() => bad.find(MsgType.error), 8000, 'AUTH error');
  check('invalid token → error{AUTH}', bad.find(MsgType.error)![1].code === 'AUTH');
  const guest = await new Sock().open(`${wsBase}/ws/mm?token=guest:${randomUUID()}`, false);
  await guest.until(() => guest.find(MsgType.error), 8000, 'guest AUTH');
  check('guest rejected from /ws/mm', guest.find(MsgType.error)![1].code === 'AUTH');
  const badMatch = await new Sock()
    .open(`${wsBase}/ws/match/${randomUUID()}?token=eyJhbGciOi.bad.token`, false)
    .catch(() => null);
  void badMatch;

  // P10-4: two accounts get matched.
  const a = await new Sock().open(`${wsBase}/ws/mm?token=${A.jwt}`);
  const b = await new Sock().open(`${wsBase}/ws/mm?token=${B.jwt}`);
  await a.until(() => a.find(MsgType.queued), 8000, 'queued A');
  const fa = await a.until(() => a.find(MsgType.matchFound), 8000, 'matchFound A');
  const fb = await b.until(() => b.find(MsgType.matchFound), 8000, 'matchFound B');
  check('two accounts matched into the same match', fa[1].matchId === fb[1].matchId);
  const mid = fa[1].matchId;
  matchIds.push(mid);

  // A solo account is offered a bot after 30 s and stays queued.
  if (!process.argv.includes('--quick')) {
    const D = await user('d');
    const d = await new Sock().open(`${wsBase}/ws/mm?token=${D.jwt}`);
    await sleep(25_000);
    check('no bot offer before 30 s', !d.find(MsgType.offerBot));
    await d.until(() => d.find(MsgType.offerBot), 10_000, 'offerBot');
    check('solo account is offered a bot at 30 s', true);
    d.ws.close();
    await admin(`/auth/v1/admin/users/${D.id}`, { method: 'DELETE' });
  }

  // An outsider with a valid login cannot join the ranked match.
  const C = await user('c');
  const out = await new Sock().open(`${wsBase}/ws/match/${mid}?token=${C.jwt}`);
  await out.until(() => out.find(MsgType.error), 8000, 'FULL');
  check('outsider rejected from a ranked match', true);
  await admin(`/auth/v1/admin/users/${C.id}`, { method: 'DELETE' });
  // A guest is rejected from a ranked match.
  const g = await new Sock().open(`${wsBase}/ws/match/${mid}?token=guest:${randomUUID()}`, false);
  await g.until(() => g.find(MsgType.error), 8000, 'guest AUTH');
  check('guest rejected from a ranked match', g.find(MsgType.error)![1].code === 'AUTH');

  // P10-5: play to the end by surrender and check the ELO afterwards.
  const ma = await new Sock().open(`${wsBase}/ws/match/${mid}?token=${A.jwt}`);
  const mb = await new Sock().open(`${wsBase}/ws/match/${mid}?token=${B.jwt}`);
  const w = await ma.until(() => ma.find(MsgType.welcome), 8000, 'welcome');
  const idxA = w[1].playerIdx;
  const cmd = (s: Sock, command: object, cid: number): void =>
    s.send([MsgType.cmd, { cid, command: command as never }]);
  const snapPhase = (s: Sock): string | undefined => {
    const last = [...s.msgs].reverse().find((m) => m[0] === MsgType.snapshot);
    if (!last) return undefined;
    const bytes = last[1] as Uint8Array;
    return String(bytes.length); // placeholder: we only need "snapshots arrive"
  };
  await ma.until(() => snapPhase(ma), 8000, 'snapshots');
  cmd(ma, { t: 'ready' }, 1);
  cmd(mb, { t: 'ready' }, 1);
  // BATTLE after prep (fast): poll by retrying the surrender until it is accepted.
  const tryCmd = async (s: Sock, command: object, cid: number): Promise<boolean> => {
    const before = s.msgs.length;
    cmd(s, command, cid);
    const r = await s.until(
      () =>
        s.msgs
          .slice(before)
          .find((m) => m[0] === MsgType.cmdResult && (m[1] as { cid: number }).cid === cid),
      5000,
      'cmdResult',
    );
    return (r[1] as { ok: boolean }).ok;
  };
  let cid = 100;
  for (let i = 0; i < 60 && !(await tryCmd(ma, { t: 'surrenderRound' }, ++cid)); i++)
    await sleep(1000);
  for (let i = 0; i < 60 && !(await tryCmd(mb, { t: 'surrenderMatch' }, ++cid)); i++)
    await sleep(1000);
  const end = await ma.until(() => ma.find(MsgType.matchEnd), 90_000, 'matchEnd');
  const endB = await mb.until(() => mb.find(MsgType.matchEnd), 10_000, 'matchEnd B');
  const dA = end[1].eloDelta ?? 0,
    dB = endB[1].eloDelta ?? 0;
  check(
    'matchEnd carries symmetric ELO deltas',
    Math.abs(dA) === 16 && dA === -dB,
    `${dA} / ${dB}`,
  );
  // P11: progress in matchEnd, equipped cosmetics message, tutorial endpoint
  const pA = end[1].progress,
    pB = endB[1].progress;
  check(
    'matchEnd carries XP progress for both accounts',
    !!pA &&
      !!pB &&
      pA.level >= 1 &&
      pA.xpTotal === end[1].xpGained &&
      pB.xpTotal === endB[1].xpGained,
    JSON.stringify([pA?.xpTotal, end[1].xpGained]),
  );
  check('welcome/cosmetics reach the clients', !!ma.find(MsgType.cosmetics));
  const tut = await fetch(`${base}/api/tutorial-done`, {
    method: 'POST',
    headers: { authorization: `Bearer ${A.jwt}` },
  });
  const tutBody = (await tut.json()) as { granted?: boolean };
  check('POST /api/tutorial-done grants once', tut.status === 200 && tutBody.granted === true);
  const tut2 = await (
    await fetch(`${base}/api/tutorial-done`, {
      method: 'POST',
      headers: { authorization: `Bearer ${A.jwt}` },
    })
  ).json();
  check('second tutorial-done grants nothing', (tut2 as { granted?: boolean }).granted === false);
  check(
    'tutorial-done needs a valid token',
    (await fetch(`${base}/api/tutorial-done`, { method: 'POST' })).status === 401,
  );
  await sleep(500);
  const [eA, eB] = [await elo(A.id), await elo(B.id)];
  check(
    'profiles updated in the database',
    eA === 1000 + dA && eB === 1000 + dB,
    `${eA} / ${eB} (A is player ${idxA})`,
  );
} catch (e) {
  failures++;
  console.log('FAIL ', e);
} finally {
  for (const id of matchIds) await admin(`/rest/v1/matches?id=eq.${id}`, { method: 'DELETE' });
  for (const u of [A, B]) await admin(`/auth/v1/admin/users/${u.id}`, { method: 'DELETE' });
}
console.log(failures ? `${failures} failure(s)` : 'mm smoke: all checks passed');
process.exit(failures ? 1 : 0);

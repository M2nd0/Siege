/**
 * Web Worker running the authoritative simulation for `LocalSimSource` (TECH_PLAN §11.2):
 * player 0 is the local player, player 1 a bot. It speaks the same msgpackr messages as the
 * server: `welcome`, one `snapshot` per tick, `events`, `cmdResult`, `pong`, `matchEnd`.
 */
import {
  CLIENT,
  MsgType,
  PROTOCOL_VERSION,
  SnapshotBuilder,
  decodeMsg,
  encodeMsg,
  encodeSnapshot,
  type ClientMsg,
  type PlayerIdx,
  type ServerMsg,
} from '@siege/shared';
import { TICK_DT, createBotFactory, createMatch, type Match, type SimEvent } from '@siege/sim';
import type { LocalParams } from './params';

export interface WorkerInit {
  type: 'init';
  params: LocalParams;
}

interface WorkerScope {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerInit | Uint8Array>) => void) | null;
}
const scope = self as unknown as WorkerScope;

const ME: PlayerIdx = 0;
let match: Match | null = null;
const builder = new SnapshotBuilder();
let visibleIds = new Set<number>();
let ended = false;
let timer: ReturnType<typeof setInterval> | null = null;

function post(msg: ServerMsg<SimEvent>): void {
  const bytes = encodeMsg(msg);
  scope.postMessage(bytes, [bytes.buffer as ArrayBuffer]);
}

/**
 * Events reach the player only when they concern an entity in the player's view (this tick or
 * the previous one) or carry no entity. P9 replaces this with the server's event filter.
 */
function filterEvents(events: SimEvent[], prevIds: Set<number>): SimEvent[] {
  return events.filter((e) => {
    if (!('id' in e)) return true;
    const id = e.id as number;
    return visibleIds.has(id) || prevIds.has(id);
  });
}

function tick(m: Match): void {
  if (ended) return;
  m.step();
  const view = m.viewFor(ME);
  const prevIds = visibleIds;
  visibleIds = new Set(view.entities.map((e) => e.id));
  post([MsgType.snapshot, encodeSnapshot(builder.build(view))]);
  const events = filterEvents(m.drainEvents(), prevIds);
  if (events.length > 0) post([MsgType.events, events]);
  if (m.phase === 'MATCH_END' && m.result) {
    ended = true;
    const r = m.result;
    post([
      MsgType.matchEnd,
      {
        winner: r.winner,
        reason: r.reason,
        score: r.score,
        rounds: r.rounds,
        xpGained: 0,
        unlocks: [],
      },
    ]);
    if (timer !== null) clearInterval(timer);
  }
}

function start(p: LocalParams): void {
  const m = createMatch({
    seed: p.seed,
    firstAttacker: p.firstAttacker,
    botFactory: createBotFactory(p.seed),
    phaseSeconds: p.fast
      ? { PREP: CLIENT.fastPrepSeconds, ROUND_END: CLIENT.fastRoundEndSeconds }
      : undefined,
  });
  m.setControlledByBot(1, p.bot);
  if (p.autopilot) m.setControlledByBot(ME, p.autopilot);
  m.start();
  if (p.hero) m.applyCommand(ME, { t: 'pickHero', heroClass: p.hero });
  match = m;
  post([
    MsgType.welcome,
    {
      playerIdx: ME,
      matchConfig: { seed: p.seed, firstAttacker: m.firstAttacker, bot: p.bot },
      mapId: m.cfg.mapId ?? 'blackforest',
      protocolVersion: PROTOCOL_VERSION,
      serverTime: performance.now(),
    },
  ]);
  // Fixed-rate loop with catch-up (bounded) so the sim keeps real time.
  const speed = p.fast ? CLIENT.fastSpeed : 1;
  const stepMs = (TICK_DT * 1000) / speed;
  let next = performance.now();
  timer = setInterval(
    () => {
      const now = performance.now();
      let n = 0;
      while (next <= now && n < 8) {
        tick(m);
        next += stepMs;
        n++;
      }
      if (now - next > stepMs * 8) next = now;
    },
    Math.max(1, Math.floor(stepMs / 2)),
  );
}

function onClientMsg(bytes: Uint8Array): void {
  const m = match;
  if (!m) return;
  const msg = decodeMsg<ClientMsg>(bytes);
  switch (msg[0]) {
    case MsgType.cmd: {
      const res = m.applyCommand(ME, msg[1].command);
      post([MsgType.cmdResult, { cid: msg[1].cid, ...res }]);
      break;
    }
    case MsgType.heroInput:
      m.applyHeroInputs(ME, msg[1]);
      break;
    case MsgType.ping:
      post([MsgType.pong, { t: msg[1].t, serverTime: performance.now() }]);
      break;
    default:
      break;
  }
}

scope.onmessage = (ev) => {
  const d = ev.data;
  if (d instanceof Uint8Array) onClientMsg(d);
  else if (d.type === 'init') start(d.params);
};

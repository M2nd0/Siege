/**
 * Web Worker running the authoritative simulation for `LocalSimSource` (TECH_PLAN §11.2):
 * player 0 is the local player, player 1 a bot. It speaks the same msgpackr messages as the
 * server: `welcome`, one `snapshot` per tick, `events`, `cmdResult`, `pong`, `matchEnd`.
 */
import {
  CLIENT,
  TUTORIAL,
  MsgType,
  PROTOCOL_VERSION,
  SnapshotBuilder,
  decodeMsg,
  encodeMsg,
  encodeSnapshot,
  type ClientMsg,
  type MapDocument,
  type EntityId,
  type PlayerIdx,
  type ServerMsg,
} from '@siege/shared';
import {
  TICK_DT,
  createBotFactory,
  createMatch,
  filterEventsFor,
  getCore,
  blockedCellsRle,
  buildUnitDebug,
  type Match,
  type SimEvent,
  type UnitDebugFrame,
} from '@siege/sim';
import type { LocalParams } from './params';

export interface WorkerInit {
  type: 'init';
  params: LocalParams;
  /** Draft map to play (editor playtest); its `meta.id` is the map id in the welcome. */
  mapDoc?: MapDocument;
}

/** Tutorial control (not part of the game protocol): pause/resume and the test-only round win. */
export interface WorkerCtl {
  type: 'ctl';
  op: 'pause' | 'resume' | 'winRound' | 'debugOn' | 'debugOff';
}

/** Debug overlay data (UNIT_CONTROL v1.2 D1), plain objects next to the msgpack protocol. */
export type WorkerDebugMsg =
  | { type: 'debug'; frame: UnitDebugFrame }
  | { type: 'debugNav'; version: number; rle: number[]; size: number };

interface WorkerScope {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerInit | WorkerCtl | Uint8Array>) => void) | null;
}
const scope = self as unknown as WorkerScope;

const ME: PlayerIdx = 0;
let match: Match | null = null;
const builder = new SnapshotBuilder();
let visibleIds = new Set<EntityId>();
let prevVisible = new Set<EntityId>();
let ended = false;
let timer: ReturnType<typeof setInterval> | null = null;
let paused = false;
let tutorialOn = false;
let lastRound = 0;
let debugOn = false;
let debugNavVersion = -1;

/** Tutorial rules per round (§12.4): round 1 the bot core is weak, round 2 the battle is short. */
function tutorialRound(m: Match): void {
  if (m.round === 1) {
    const core = getCore(m.world);
    core.hp = core.maxHp = TUTORIAL.botCoreHp;
  } else if (m.cfg.phaseSeconds) {
    m.cfg.phaseSeconds.BATTLE = TUTORIAL.defendSeconds;
  }
}

function post(msg: ServerMsg<SimEvent>): void {
  const bytes = encodeMsg(msg);
  scope.postMessage(bytes, [bytes.buffer as ArrayBuffer]);
}

/** Debug overlay: the real unit state every 2nd tick, the blocked-cell mask when it changes. */
function postDebug(m: Match): void {
  const w = m.world;
  if (w.nav.version !== debugNavVersion) {
    debugNavVersion = w.nav.version;
    const msg: WorkerDebugMsg = {
      type: 'debugNav',
      version: debugNavVersion,
      rle: blockedCellsRle(w),
      size: w.nav.size,
    };
    scope.postMessage(msg);
  }
  if (w.tick % 2 === 0) {
    const msg: WorkerDebugMsg = { type: 'debug', frame: buildUnitDebug(w) };
    scope.postMessage(msg);
  }
}

function tick(m: Match): void {
  if (ended || paused) return;
  m.step();
  if (debugOn) postDebug(m);
  if (match && tutorialOn && m.round !== lastRound) {
    lastRound = m.round;
    tutorialRound(m);
  }
  const view = m.viewFor(ME);
  // Two sets swapped each tick instead of a new Set (and a mapped array) per tick.
  const prevIds = visibleIds;
  visibleIds = prevVisible;
  prevVisible = prevIds;
  visibleIds.clear();
  for (const e of view.entities) visibleIds.add(e.id);
  post([MsgType.snapshot, encodeSnapshot(builder.build(view))]);
  const events = filterEventsFor(m.drainEvents(), ME, view.side, visibleIds, prevIds);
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

function start(p: LocalParams, mapDoc?: MapDocument): void {
  const m = createMatch({
    seed: p.seed,
    mapId: mapDoc?.meta.id,
    mapDoc,
    firstAttacker: p.firstAttacker,
    botFactory: createBotFactory(p.seed),
    phaseSeconds: p.tutorial
      ? { PREP: TUTORIAL.prepSeconds }
      : p.fast
        ? { PREP: CLIENT.fastPrepSeconds, ROUND_END: CLIENT.fastRoundEndSeconds }
        : undefined,
  });
  tutorialOn = p.tutorial;
  if (tutorialOn) {
    lastRound = m.round;
    tutorialRound(m);
  }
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
      // Tutorial: the bot is ready as soon as the player is (the 300 s PREP is not waited out).
      if (res.ok && tutorialOn && msg[1].command.t === 'ready') m.applyCommand(1, { t: 'ready' });
      post([MsgType.cmdResult, { cid: msg[1].cid, ...res }]);
      if (res.ok && msg[1].command.t === 'saveTemplate') {
        post([MsgType.templates, m.viewFor(ME).templates]);
      }
      break;
    }
    case MsgType.heroInput:
      m.applyHeroInputs(ME, msg[1].inputs);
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
  else if (d.type === 'init') {
    debugOn = d.params.debug;
    start(d.params, d.mapDoc);
  } else if (d.type === 'ctl') {
    if (d.op === 'debugOn') {
      debugOn = true;
      debugNavVersion = -1;
    } else if (d.op === 'debugOff') debugOn = false;
    else if (d.op === 'pause') paused = true;
    else if (d.op === 'resume') paused = false;
    else if (match) {
      // Test hook: the bot gives up the round, the player wins it.
      paused = false;
      match.applyCommand(1, { t: 'surrenderRound' });
    }
  }
};

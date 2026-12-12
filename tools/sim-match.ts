// Headless bot-vs-bot match runner (TECH_PLAN §15.2):
//   pnpm sim:match --att=hard --def=medium --seed=42
// Player 0 (difficulty --att) attacks in round 1; roles swap per §5.11, difficulties stay.
import { performance } from 'node:perf_hooks';
import { BOT_LEVELS, type BotLevel } from '../packages/shared/src/index';
import {
  TICK_DT,
  getCore,
  runHeadless,
  type Match,
  type SimEvent,
} from '../packages/sim/src/index';

const TICK_DT_SECONDS = TICK_DT;
/** Labels of live structures (a destroyed one is gone from the world when its event drains). */
const labels = new Map<number, string>();

function arg(name: string, def: string): string {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
}

function level(name: string): BotLevel {
  const v = arg(name, 'hard') as BotLevel;
  if (!BOT_LEVELS.includes(v)) throw new Error(`--${name} must be one of ${BOT_LEVELS.join('|')}`);
  return v;
}

const att = level('att');
const def = level('def');
const seed = Number(arg('seed', '42'));
const maxRounds = Number(arg('rounds', '0')) || undefined;
/** U1: unit orders that ended `blocked` (stuck at a blocker, UNIT_CONTROL M8), by side. */
const blocked = { ATT: 0, DEF: 0 };
let orderDone = 0;
const causes: Record<string, number> = {};
const causeKinds: Record<string, number> = {};
const spots: Record<string, number> = {};

const t0 = performance.now();
let battleTick = -1;
const time = (m: Match): string => {
  const s = (m.world.tick * TICK_DT_SECONDS).toFixed(1).padStart(7);
  return `[${s}s R${m.round} ${m.phase.padEnd(9)}]`;
};
const who = (m: Match, p: number): string =>
  `P${p}(${p === 0 ? att : def}, ${m.sideOf(p as 0 | 1)})`;

function onEvent(ev: SimEvent, m: Match): void {
  switch (ev.t) {
    case 'phase':
      console.log(`${time(m)} phase → ${ev.phase}`);
      if (ev.phase === 'BATTLE') battleTick = m.world.tick;
      break;
    case 'wave_sent':
      console.log(`${time(m)} wave ${ev.waveId} sent on ${ev.route} (${ev.size} units)`);
      break;
    case 'death':
    case 'breach': {
      const label = labels.get(ev.id);
      if (label) console.log(`${time(m)} structure destroyed: ${label}`);
      break;
    }
    case 'order_result':
      if (ev.result === 'blocked') {
        blocked[ev.side]++;
        const c = ev.cause ?? 'other';
        causes[c] = (causes[c] ?? 0) + 1;
        const k = `${ev.side}/${ev.kind}/${c}`;
        causeKinds[k] = (causeKinds[k] ?? 0) + 1;
        const sp = `${k} @${Math.round(ev.x / 4) * 4},${Math.round(ev.z / 4) * 4}`;
        spots[sp] = (spots[sp] ?? 0) + 1;
      } else orderDone++;
      break;
    case 'tunnel_open':
      console.log(`${time(m)} tunnel open`);
      break;
    case 'round_end':
      console.log(`${time(m)} ROUND ${ev.round}: winner ${who(m, ev.winner)} by ${ev.reason}`);
      break;
    default:
      break;
  }
}

function onTick(m: Match): void {
  if (m.world.tick % 5 === 0 || m.phase === 'PREP') {
    for (const e of m.world.entities.values())
      if (e.kind === 'Structure' && !labels.has(e.id))
        labels.set(e.id, `${e.side} ${e.mapKey ?? e.type}`);
  }
  if (m.phase !== 'BATTLE' && m.phase !== 'OVERTIME') return;
  const t = m.world.tick - battleTick;
  if (battleTick >= 0 && t % 200 === 0) {
    const core = getCore(m.world);
    console.log(`${time(m)} core HP ${Math.round(core.hp)} / ${core.maxHp}`);
  }
}

console.log(`SIEGE sim:match seed=${seed}  P0=${att} (attacks round 1)  P1=${def}`);
const res = runHeadless({
  seed,
  levels: { 0: att, 1: def },
  firstAttacker: 0,
  maxRounds,
  onEvent,
  onTick,
});
const ms = performance.now() - t0;
const r = res.result;
console.log('');
for (const rd of res.rounds) {
  console.log(
    `round ${rd.round}: ATT P${rd.attacker} — winner P${rd.winner} (${rd.reason}), core damage ${Math.round(rd.coreDamage)}, battle ${(rd.battleTicks * TICK_DT_SECONDS).toFixed(0)} s${rd.overtime ? ', overtime' : ''}, routes ${rd.routes.join(' ') || '-'}, heroes ${rd.heroes.join('/')}`,
  );
}
console.log(
  `FINAL: ${r ? `winner ${r.winner === null ? 'none' : who(res.match, r.winner)} (${r.reason}), score ${r.score[0]}:${r.score[1]}` : 'no result'}`,
);
console.log(
  `wall time ${(ms / 1000).toFixed(2)} s, ${res.ticks} ticks (${(ms / res.ticks).toFixed(3)} ms/tick)`,
);
console.log(
  `blocked/stuck orders: ${blocked.ATT + blocked.DEF} (ATT ${blocked.ATT}, DEF ${blocked.DEF}), orders done: ${orderDone}; rounds finished: ${res.rounds.length}${maxRounds ? ` of ${maxRounds}` : ''}, match phase ${res.match.phase}`,
);

console.log(`blocked by cause: ${JSON.stringify(causes)}`);
console.log(`blocked by side/kind/cause: ${JSON.stringify(causeKinds)}`);
console.log(
  `top blocked spots: ${Object.entries(spots)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([k, v]) => `${k} x${v}`)
    .join(' | ')}`,
);

// Headless balance batch (TECH_PLAN §15.3):
//   pnpm sim:balance --rounds=200 --difficulty=hard [--seed=1] [--jobs=4]
// Runs N single rounds bot vs bot with random seeds and random hero picks and writes
// reports/balance-<date>.md (ATT win rate overall / per route used / per hero class, core
// damage, round time, overtime frequency). Rounds run in parallel worker processes.
import { fork } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  BOT_LEVELS,
  HERO_CLASSES,
  ROUTE_IDS,
  createRng,
  type BotLevel,
  type HeroClass,
  type RouteId,
} from '../packages/shared/src/index';
import { TICK_DT, runHeadless } from '../packages/sim/src/index';

interface RoundRow {
  seed: number;
  attWin: boolean;
  attHero: HeroClass;
  defHero: HeroClass;
  routes: RouteId[];
  coreDamage: number;
  seconds: number;
  overtime: boolean;
}

function arg(name: string, def: string): string {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
}

/** Round i of the batch: seed and hero picks come from the batch RNG (reproducible). */
function roundSpec(base: number, i: number): { seed: number; att: HeroClass; def: HeroClass } {
  const rng = createRng(base * 1_000_003 + i * 7919);
  return {
    seed: rng.int(1, 0x7fffffff),
    att: rng.pick(HERO_CLASSES),
    def: rng.pick(HERO_CLASSES),
  };
}

function runRound(base: number, i: number, level: BotLevel): RoundRow {
  const spec = roundSpec(base, i);
  // Player 0 attacks; one round only.
  const res = runHeadless({
    seed: spec.seed,
    levels: { 0: level, 1: level },
    firstAttacker: 0,
    heroClass: { 0: spec.att, 1: spec.def },
    maxRounds: 1,
  });
  const r = res.rounds[0]!;
  return {
    seed: spec.seed,
    attWin: r.winner === 0,
    attHero: spec.att,
    defHero: spec.def,
    routes: [...new Set(r.routes)].sort(),
    coreDamage: r.coreDamage,
    seconds: r.battleTicks * TICK_DT,
    overtime: r.overtime,
  };
}

const pct = (a: number, b: number): string => (b === 0 ? '–' : `${((100 * a) / b).toFixed(1)} %`);

function rateTable(
  title: string,
  rows: RoundRow[],
  keys: readonly string[],
  has: (r: RoundRow, k: string) => boolean,
): string {
  const lines = [`| ${title} | rounds | ATT win rate |`, '|---|---|---|'];
  for (const k of keys) {
    const sel = rows.filter((r) => has(r, k));
    lines.push(`| ${k} | ${sel.length} | ${pct(sel.filter((r) => r.attWin).length, sel.length)} |`);
  }
  return lines.join('\n');
}

function report(rows: RoundRow[], level: BotLevel, base: number, ms: number): string {
  const n = rows.length;
  const wins = rows.filter((r) => r.attWin).length;
  const avg = (f: (r: RoundRow) => number): number => rows.reduce((s, r) => s + f(r), 0) / n;
  const date = new Date().toISOString().slice(0, 10);
  return [
    `# SIEGE balance batch — ${date}`,
    '',
    `${n} rounds, ${level} vs ${level}, batch seed ${base}, random hero picks (TECH_PLAN §15.3).`,
    `Wall time ${(ms / 1000).toFixed(1)} s.`,
    '',
    '## Summary',
    '',
    `| metric | value |`,
    '|---|---|',
    `| ATT win rate | ${pct(wins, n)} (${wins}/${n}) |`,
    `| average core damage | ${avg((r) => r.coreDamage).toFixed(0)} |`,
    `| average round time (battle + overtime) | ${avg((r) => r.seconds).toFixed(1)} s |`,
    `| overtime frequency | ${pct(rows.filter((r) => r.overtime).length, n)} |`,
    '',
    'Target: ATT win rate 40–60 % overall; no hero class above 60 % or below 40 % in either role.',
    '',
    '## ATT win rate per route used (a round counts for every route the attacker sent a wave on)',
    '',
    rateTable('route', rows, ROUTE_IDS, (r, k) => r.routes.includes(k as RouteId)),
    '',
    '## ATT win rate per ATT hero class',
    '',
    rateTable('ATT hero', rows, HERO_CLASSES, (r, k) => r.attHero === k),
    '',
    '## ATT win rate per DEF hero class',
    '',
    rateTable('DEF hero', rows, HERO_CLASSES, (r, k) => r.defHero === k),
    '',
  ].join('\n');
}

const rounds = Number(arg('rounds', '200'));
const level = arg('difficulty', 'hard') as BotLevel;
const base = Number(arg('seed', '1'));
if (!BOT_LEVELS.includes(level)) throw new Error(`--difficulty must be ${BOT_LEVELS.join('|')}`);
if (!(rounds > 0)) throw new Error('--rounds must be > 0');

const worker = process.argv.find((x) => x.startsWith('--worker='));
if (worker) {
  // Worker process: rounds i ≡ w (mod jobs); one JSON line per round.
  const [w, jobs] = worker.slice(9).split('/').map(Number) as [number, number];
  for (let i = w; i < rounds; i += jobs) {
    process.stdout.write(`${JSON.stringify(runRound(base, i, level))}\n`);
  }
} else {
  const jobs = Math.max(1, Math.min(Number(arg('jobs', String(cpus().length))), rounds));
  const t0 = performance.now();
  const self = fileURLToPath(import.meta.url);
  const rows: RoundRow[] = [];
  const done = Array.from({ length: jobs }, (_, w) => {
    const child = fork(
      self,
      [`--rounds=${rounds}`, `--difficulty=${level}`, `--seed=${base}`, `--worker=${w}/${jobs}`],
      { silent: true, execArgv: process.execArgv },
    );
    let buf = '';
    child.stdout!.on('data', (d: Buffer) => {
      buf += d.toString();
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        rows.push(JSON.parse(line) as RoundRow);
        if (rows.length % 20 === 0) console.log(`${rows.length}/${rounds} rounds`);
      }
    });
    child.stderr!.on('data', (d: Buffer) => process.stderr.write(d));
    return new Promise<void>((resolve, reject) =>
      child.on('exit', (code) =>
        code === 0 ? resolve() : reject(new Error(`worker ${w}: ${code}`)),
      ),
    );
  });
  await Promise.all(done);
  rows.sort((a, b) => a.seed - b.seed);
  const md = report(rows, level, base, performance.now() - t0);
  const out = join(
    dirname(self),
    '..',
    'reports',
    `balance-${new Date().toISOString().slice(0, 10)}.md`,
  );
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, md);
  console.log(md);
  console.log(`written ${out}`);
}

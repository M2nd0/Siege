// Headless unit-movement scenario runner (UNIT_CONTROL v1.2 D2/D3):
//   pnpm sim:scenario S1 [--seed=N] [--ascii] [--json=file] [--replay=file]
//   pnpm sim:scenario all
//   pnpm sim:scenario --map=x0,z0,x1,z1[,step]   (ASCII dump of the map)
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import {
  SCENARIOS,
  asciiMap,
  createWorld,
  formatReport,
  runScenario,
  type ReplayLog,
} from '../packages/sim/src/index';

function flag(name: string): string | undefined {
  const a = process.argv.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  if (!a) return undefined;
  return a.includes('=') ? a.slice(name.length + 3) : '';
}

const mapArg = flag('map');
if (mapArg) {
  const [x0, z0, x1, z1, step] = mapArg.split(',').map(Number) as [
    number,
    number,
    number,
    number,
    number?,
  ];
  console.log(
    asciiMap(createWorld({ seed: 1, techLocks: false }), [], { x0, z0, x1, z1, step: step ?? 1 }),
  );
  process.exit(0);
}

const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const seed = Number(flag('seed') ?? '1');
const ascii = flag('ascii') !== undefined;
const jsonOut = flag('json');
const replayFile = flag('replay');
const list =
  names.length === 0 || names[0] === 'all'
    ? SCENARIOS
    : SCENARIOS.filter((s) => names.includes(s.id));
if (list.length === 0) {
  console.error(`unknown scenario; available: ${SCENARIOS.map((s) => s.id).join(' ')}`);
  process.exit(2);
}
let failed = 0;
for (const sc of list) {
  const replay = replayFile
    ? (JSON.parse(readFileSync(replayFile, 'utf8')) as ReplayLog)
    : undefined;
  const r = runScenario(sc, {
    seed: replay?.seed ?? seed,
    ascii,
    replay,
    clock: () => performance.now(),
  });
  console.log(formatReport(r, sc, ascii));
  if (jsonOut !== undefined)
    writeFileSync(jsonOut || `${sc.id}.replay.json`, JSON.stringify(r.log));
  if (!r.pass) failed++;
}
process.exit(failed > 0 ? 1 : 0);

import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { castAbility } from '../abilities/abilities';
import { placeStructure } from '../structures/build';
import { buyGuards } from '../units/guards';
import { buyUnits, sendWave } from '../waves/waves';
import { stateHash } from '../world/hash';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';
import { finishQueues, newWorld, run } from './helpers';

/** A busy scripted round touching every P2 system. Returns the final hash and ms per tick. */
function scriptedBattle(seed: number): { hash: number; msPerTick: number; w: World } {
  const w = newWorld(seed);
  w.economy.ATT.gold = 20000;
  w.economy.DEF.gold = 20000;
  w.phase = 'PREP';
  const builds = [
    ['arrowTower', 165, 112],
    ['ballista', 165, 140],
    ['magicTower', 150, 86],
    ['arrowTower', 70, 166],
    ['spikes', 160, 126],
    ['iceRune', 162, 129],
    ['trapdoor', 160, 131],
    ['burningOil', 72, 120],
    ['listeningPost', 120, 150],
    ['stoneWall', 140, 127, 1],
  ] as const;
  for (const [t, x, z, rot] of builds) {
    const r = placeStructure(w, t, x, z, rot ?? 0);
    if (!r.ok) throw new Error(`${t}: ${r.reason}`);
  }
  buyGuards(w, 'footman', 6);
  finishQueues(w);
  buyGuards(w, 'crossbowman', 4);
  buyGuards(w, 'priest', 1);
  finishQueues(w);
  const ids = (type: string, n: number) => {
    const r = buyUnits(w, type, n);
    if (!r.ok) throw new Error(r.reason);
    return finishQueues(w);
  };
  const r1 = [
    ...ids('swordsman', 10),
    ...ids('shieldbearer', 4),
    ...ids('ram', 1),
    ...ids('archer', 5),
  ];
  const r2 = [...ids('ladderBearer', 2), ...ids('swordsman', 8), ...ids('catapult', 1)];
  const r3 = [...ids('sapper', 2), ...ids('swordsman', 4)];
  w.phase = 'BATTLE';
  const t0 = performance.now();
  expect(sendWave(w, { unitIds: r1, route: 'R1' }).ok).toBe(true);
  run(w, secondsToTicks(8));
  expect(sendWave(w, { unitIds: r2, route: 'R2' }).ok).toBe(true);
  run(w, secondsToTicks(8));
  expect(sendWave(w, { unitIds: r3, route: 'R3' }).ok).toBe(true);
  run(w, secondsToTicks(20));
  castAbility(w, 'fireRain', { x: 160, z: 128 });
  run(w, secondsToTicks(60));
  const ticks = secondsToTicks(96);
  return { hash: stateHash(w), msPerTick: (performance.now() - t0) / ticks, w };
}

describe('P2 integration', () => {
  it('a scripted battle with every system is deterministic', () => {
    const a = scriptedBattle(77);
    const b = scriptedBattle(77);
    expect(a.hash).toBe(b.hash);
    console.log(`[P2 battle] ${a.msPerTick.toFixed(3)} ms/tick, entities ${a.w.entities.size}`);
    expect(a.w.tunnel.started).toBe(true);
    expect(a.w.economy.ATT.earned).toBeGreaterThan(0);
  });
});

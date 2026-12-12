import { describe, expect, it } from 'vitest';
import {
  COMMAND_RULES,
  type Command,
  type CommandType,
  type EntityId,
  type Phase,
  type PlayerIdx,
} from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { createMatch, type Match } from '../match/match';
import { destroyStructure } from '../structures/structures';
import { spawnUnit } from '../units/spawn';
import type { StructureEntity } from '../world/entities';
import { getCore } from '../world/world';
import { mapStructure, setPhase, structuresOfType } from './helpers';

/** P0 attacks in round 1. */
const ATT: PlayerIdx = 0;
const DEF: PlayerIdx = 1;

function match(phase: Phase): Match {
  const m = createMatch({ seed: 11, firstAttacker: 0, humanWaves: true, techLocks: false });
  m.start();
  setPhase(m, phase);
  return m;
}

const hit = { id: 0 as const, side: 'ATT' as const, x: 0, z: 0 };

function placed(m: Match, structureType: 'woodWall' | 'reinforcementGate' | 'spikes'): EntityId {
  const r = m.applyCommand(DEF, { t: 'place', structureType, cell: { x: 85, z: 100 }, rot: 0 });
  expect(r.ok).toBe(true);
  return r.ok ? r.id! : (0 as EntityId);
}

function idleAtt(m: Match, n = 1): EntityId[] {
  const at = m.world.map.def.attackerSpawn;
  return Array.from(
    { length: n },
    (_, i) => spawnUnit(m.world, 'swordsman', 'ATT', at.x + i, at.z).id,
  );
}

function sentWave(m: Match): number {
  const r = m.applyCommand(ATT, { t: 'sendWave', unitIds: idleAtt(m, 2), route: 'R1' });
  expect(r.ok).toBe(true);
  return r.ok ? r.id! : 0;
}

interface Case {
  /** Player sending it (side follows from round 1). */
  p: PlayerIdx;
  ok: Phase;
  wrong: Phase;
  cmd: (m: Match) => Command;
  /** Gold-costing: rejected with `gold` when the side has none. */
  gold?: boolean;
}

const CASES: Record<CommandType, Case> = {
  pickHero: {
    p: ATT,
    ok: 'PREP',
    wrong: 'COUNTDOWN',
    cmd: () => ({ t: 'pickHero', heroClass: 'thief' }),
  },
  ready: { p: DEF, ok: 'PREP', wrong: 'BATTLE', cmd: () => ({ t: 'ready' }) },
  pickAbilities: {
    p: ATT,
    ok: 'PREP',
    wrong: 'BATTLE',
    cmd: () => ({ t: 'pickAbilities', a: 'fireRain', b: 'freezeWall' }),
  },
  buyUnits: {
    p: ATT,
    ok: 'BATTLE',
    wrong: 'COUNTDOWN',
    // Without gold the units are queued (v1.1 §3.3, queue.test.ts).
    cmd: () => ({ t: 'buyUnits', unitType: 'swordsman', count: 2 }),
  },
  cancelQueued: {
    p: ATT,
    ok: 'BATTLE',
    wrong: 'COUNTDOWN',
    cmd: (m) => {
      m.world.queue.items.push({
        seq: 1,
        side: 'ATT',
        buildingId: 0,
        unitType: 'swordsman',
        endTick: 0,
      });
      return { t: 'cancelQueued', buildingId: 0 };
    },
  },
  saveTemplate: {
    p: ATT,
    ok: 'COUNTDOWN',
    wrong: 'LOBBY',
    cmd: () => ({
      t: 'saveTemplate',
      slot: 1,
      template: { units: { archer: 3 }, route: 'R2', target: 'nearest_structure' },
    }),
  },
  sendWave: {
    p: ATT,
    ok: 'BATTLE',
    wrong: 'PREP',
    gold: true,
    cmd: (m) => {
      m.world.waves.templates[ATT][0] = { units: { swordsman: 3 }, route: 'R1', target: 'core' };
      return { t: 'sendWave', templateSlot: 0 };
    },
  },
  redirectWave: {
    p: ATT,
    ok: 'OVERTIME',
    wrong: 'PREP',
    cmd: (m) => ({ t: 'redirectWave', waveId: m.phase === 'PREP' ? 1 : sentWave(m), route: 'R2' }),
  },
  cancelWave: {
    p: ATT,
    ok: 'BATTLE',
    wrong: 'ROUND_END',
    cmd: (m) => ({ t: 'cancelWave', waveId: m.phase === 'BATTLE' ? sentWave(m) : 1 }),
  },
  castAbility: {
    p: ATT,
    ok: 'BATTLE',
    wrong: 'PREP',
    gold: true,
    cmd: (m) => ({
      t: 'castAbility',
      ability: 'fireRain',
      point: { x: getCore(m.world).pos.x, z: 128 },
    }),
  },
  place: {
    p: DEF,
    ok: 'PREP',
    wrong: 'COUNTDOWN',
    gold: true,
    cmd: () => ({ t: 'place', structureType: 'arrowTower', cell: { x: 85, z: 100 }, rot: 0 }),
  },
  sell: {
    p: DEF,
    ok: 'PREP',
    wrong: 'BATTLE',
    cmd: (m) => {
      const ph = m.phase;
      setPhase(m, 'PREP');
      const id = placed(m, 'woodWall');
      setPhase(m, ph);
      return { t: 'sell', id };
    },
  },
  move: {
    p: DEF,
    ok: 'PREP',
    wrong: 'BATTLE',
    cmd: (m) => {
      const ph = m.phase;
      setPhase(m, 'PREP');
      const id = placed(m, 'woodWall');
      setPhase(m, ph);
      return { t: 'move', id, cell: { x: 90, z: 100 }, rot: 1 };
    },
  },
  upgrade: {
    p: DEF,
    ok: 'BATTLE',
    wrong: 'OVERTIME',
    gold: true,
    cmd: (m) => {
      const ph = m.phase;
      setPhase(m, 'PREP');
      const id = placed(m, 'woodWall');
      setPhase(m, ph);
      return { t: 'upgrade', id, upgrade: 'stone' };
    },
  },
  buyGuard: {
    p: DEF,
    ok: 'OVERTIME',
    wrong: 'COUNTDOWN',
    cmd: () => ({ t: 'buyGuard', guardType: 'crossbowman', count: 2, spawn: 'core' }),
  },
  buyWallArcher: {
    p: DEF,
    ok: 'OVERTIME',
    wrong: 'COUNTDOWN',
    cmd: (m) => ({
      t: 'buyWallArcher',
      wallId: [...m.world.entities.values()].find(
        (e) => e.kind === 'Structure' && e.side === 'DEF' && e.type === 'map_wall',
      )!.id,
    }),
    gold: true,
  },
  repair: {
    p: DEF,
    ok: 'BATTLE',
    wrong: 'ROUND_END',
    gold: true,
    cmd: (m) => {
      const seg = mapStructure(m.world, 'outer_north_5');
      // Below the 60 % battle repair cap (v1.1 §6).
      applyDamage(m.world, seg, 900, hit, 'melee');
      return { t: 'repair', id: seg.id };
    },
  },
  cancelRepair: {
    p: DEF,
    ok: 'PREP',
    wrong: 'COUNTDOWN',
    cmd: (m) => {
      const seg = mapStructure(m.world, 'outer_north_5');
      seg.repair = { pausedUntil: 0, debt: 0 };
      return { t: 'cancelRepair', id: seg.id };
    },
  },
  rebuild: {
    p: DEF,
    ok: 'PREP',
    wrong: 'OVERTIME',
    gold: true,
    cmd: (m) => {
      const seg = mapStructure(m.world, 'outer_north_5');
      destroyStructure(m.world, seg, 'ATT', 'melee');
      return { t: 'rebuild', id: seg.id };
    },
  },
  callReinforcements: {
    p: DEF,
    ok: 'BATTLE',
    wrong: 'PREP',
    cmd: (m) => {
      const ph = m.phase;
      setPhase(m, 'PREP');
      const gateId = placed(m, 'reinforcementGate');
      setPhase(m, ph);
      return { t: 'callReinforcements', gateId };
    },
  },
  order: {
    p: ATT,
    ok: 'BATTLE',
    wrong: 'PREP',
    cmd: (m) => ({ t: 'order', unitIds: idleAtt(m), kind: 'move', point: { x: 180, z: 200 } }),
  },
  setStance: {
    p: ATT,
    ok: 'BATTLE',
    wrong: 'PREP',
    cmd: (m) => ({ t: 'setStance', unitIds: idleAtt(m), fire: 'holdFire' }),
  },
  heroMode: { p: DEF, ok: 'OVERTIME', wrong: 'PREP', cmd: () => ({ t: 'heroMode', on: true }) },
  wheel: {
    p: DEF,
    ok: 'BATTLE',
    wrong: 'PREP',
    cmd: () => ({ t: 'wheel', option: 'buyFootmen' }),
  },
  surrenderRound: { p: DEF, ok: 'BATTLE', wrong: 'PREP', cmd: () => ({ t: 'surrenderRound' }) },
  surrenderMatch: {
    p: ATT,
    ok: 'PREP',
    wrong: 'LOBBY',
    cmd: (m) => {
      m.round = 2;
      return { t: 'surrenderMatch' };
    },
  },
};

describe('command layer (TECH_PLAN §5.9)', () => {
  it('covers every command of the table', () => {
    expect(Object.keys(CASES).sort()).toEqual(Object.keys(COMMAND_RULES).sort());
  });

  for (const [name, c] of Object.entries(CASES)) {
    describe(name, () => {
      it(`accepted in ${c.ok}`, () => {
        const m = match(c.ok);
        const r = m.applyCommand(c.p, c.cmd(m));
        expect(r).toMatchObject({ ok: true });
      });

      it(`rejected in ${c.wrong}`, () => {
        const m = match(c.wrong);
        const cmd = c.cmd(m);
        setPhase(m, c.wrong);
        expect(m.applyCommand(c.p, cmd)).toEqual({ ok: false, reason: 'phase' });
      });

      it('rejected for the wrong side', () => {
        const rule = COMMAND_RULES[name as CommandType];
        if (rule.side === 'both') return;
        const m = match(c.ok);
        const cmd = c.cmd(m);
        expect(m.applyCommand(c.p === 0 ? 1 : 0, cmd)).toEqual({ ok: false, reason: 'side' });
      });

      if (c.gold) {
        it('rejected with insufficient gold and changes nothing', () => {
          const m = match(c.ok);
          const cmd = c.cmd(m);
          const side = m.sideOf(c.p);
          m.world.economy[side].gold = 0;
          const n = m.world.entities.size;
          expect(m.applyCommand(c.p, cmd)).toEqual({ ok: false, reason: 'gold' });
          expect(m.world.entities.size).toBe(n);
          expect(m.world.economy[side].gold).toBe(0);
        });
      }
    });
  }

  it('rejects malformed and unknown commands without throwing', () => {
    const m = match('BATTLE');
    expect(m.applyCommand(0, { t: 'nope' } as unknown as Command)).toEqual({
      ok: false,
      reason: 'unknown',
    });
    expect(m.applyCommand(0, null as unknown as Command).ok).toBe(false);
    expect(
      m.applyCommand(0, { t: 'order', unitIds: 'x', kind: 'move' } as unknown as Command).ok,
    ).toBe(false);
    expect(
      m.applyCommand(1, {
        t: 'place',
        structureType: 'arrowTower',
        cell: null,
        rot: 0,
      } as unknown as Command),
    ).toEqual({ ok: false, reason: 'cell' });
    expect(
      m.applyCommand(0, { t: 'castAbility', ability: 'fireRain' } as unknown as Command).ok,
    ).toBe(false);
  });

  it('orders only own units; attack targets must be visible', () => {
    const m = match('BATTLE');
    const guard = spawnUnit(m.world, 'footman', 'DEF', 120, 128);
    const [mine] = idleAtt(m);
    expect(
      m.applyCommand(ATT, { t: 'order', unitIds: [guard.id], kind: 'move', point: { x: 1, z: 1 } }),
    ).toEqual({ ok: false, reason: 'units' });
    // The guard deep in the castle is not in ATT vision.
    m.world.vis.compute(m.world);
    expect(
      m.applyCommand(ATT, {
        t: 'order',
        unitIds: [mine!],
        kind: 'attackTarget',
        targetId: guard.id,
      }),
    ).toEqual({ ok: false, reason: 'target' });
    const gate = structuresOfType(m.world, 'map_gate')[0]!;
    expect(
      m.applyCommand(ATT, { t: 'order', unitIds: [mine!], kind: 'attackTarget', targetId: gate.id })
        .ok,
    ).toBe(true);
    expect(m.applyCommand(ATT, { t: 'order', unitIds: [mine!], kind: 'hold' }).ok).toBe(true);
  });

  it('ordered wave units leave their wave', () => {
    const m = match('BATTLE');
    const waveId = sentWave(m);
    const ids = m.world.waves.list.find((w) => w.id === waveId)!.unitIds;
    expect(m.applyCommand(ATT, { t: 'order', unitIds: [ids[0]!], kind: 'stop' }).ok).toBe(true);
    expect(m.world.entities.get(ids[0]!)).toMatchObject({ waveId: 0 });
  });

  it('hero mode toggles with a 3 s cooldown', () => {
    const m = match('BATTLE');
    expect(m.applyCommand(0, { t: 'heroMode', on: true }).ok).toBe(true);
    expect(m.applyCommand(0, { t: 'heroMode', on: true })).toEqual({
      ok: false,
      reason: 'already',
    });
    expect(m.applyCommand(0, { t: 'heroMode', on: false })).toEqual({
      ok: false,
      reason: 'cooldown',
    });
    for (let i = 0; i < 60; i++) m.step();
    expect(m.applyCommand(0, { t: 'heroMode', on: false }).ok).toBe(true);
  });

  it('wheel options act on the side’s own units and economy', () => {
    const m = match('BATTLE');
    idleAtt(m, 3);
    expect(m.applyCommand(ATT, { t: 'wheel', option: 'holdPosition' }).ok).toBe(true);
    expect(m.applyCommand(ATT, { t: 'wheel', option: 'attackMainGate' }).ok).toBe(true);
    expect(m.applyCommand(ATT, { t: 'wheel', option: 'retreat' }).ok).toBe(true);
    expect(m.applyCommand(ATT, { t: 'wheel', option: 'guardsHold' })).toEqual({
      ok: false,
      reason: 'option',
    });
    expect(m.applyCommand(DEF, { t: 'wheel', option: 'buyCrossbowmen' }).ok).toBe(true);
    for (let i = 0; i < 400; i++) m.step(); // 1 s production per guard
    expect(m.applyCommand(DEF, { t: 'wheel', option: 'guardsToMainGate' }).ok).toBe(true);
    expect(m.applyCommand(DEF, { t: 'wheel', option: 'repairCore' })).toEqual({
      ok: false,
      reason: 'full',
    });
    const seg = mapStructure(m.world, 'outer_north_5') as StructureEntity;
    applyDamage(m.world, seg, 900, hit, 'melee');
    expect(m.applyCommand(DEF, { t: 'wheel', option: 'repairWeakestWall' }).ok).toBe(true);
    expect(seg.repair).not.toBeNull();
  });
});

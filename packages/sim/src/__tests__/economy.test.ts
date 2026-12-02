import { describe, expect, it } from 'vitest';
import { ECONOMY } from '@siege/shared';
import { applyDamage } from '../combat/damage';
import {
  enemySpentLabel,
  resetEconomies,
  spend,
  spentFraction,
  spentQuarter,
} from '../economy/economy';
import { placeStructure } from '../structures/build';
import { spawnUnit } from '../units/spawn';
import { sendWave } from '../waves/waves';
import type { StructureEntity } from '../world/entities';
import { secondsToTicks } from '../time';
import { newWorld, run } from './helpers';

describe('economy (TECH_PLAN §5.8, §6.2)', () => {
  it('passive income over 10 s = rate × 10', () => {
    const w = newWorld();
    run(w, secondsToTicks(10));
    expect(w.economy.ATT.gold).toBe(800 + 10 * 10);
    expect(w.economy.DEF.gold).toBe(1200 + 3 * 10);
    expect(Number.isInteger(w.economy.DEF.gold)).toBe(true);
    expect(w.economy.ATT.earned).toBe(100);
  });

  it('pays kill bounties to the killer side: unit 4, troll ×5', () => {
    const w = newWorld();
    const foot = spawnUnit(w, 'footman', 'DEF', 200, 200);
    applyDamage(w, foot, 1000, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    expect(w.economy.ATT.gold).toBe(800 + 4);
    const troll = spawnUnit(w, 'troll', 'ATT', 210, 200);
    applyDamage(w, troll, 5000, { id: 0, side: 'DEF', x: 0, z: 0 }, 'projectile');
    expect(w.economy.DEF.gold).toBe(1200 + 20);
    const own = spawnUnit(w, 'swordsman', 'ATT', 220, 200);
    applyDamage(w, own, 1000, { id: 0, side: 'ATT', x: 0, z: 0 }, 'aoe');
    expect(w.economy.ATT.gold).toBe(804);
  });

  it('pays ATT structure bounties: wall 15, tower 40, gate 60', () => {
    const w = newWorld();
    const r = placeStructure(w, 'arrowTower', 85, 100);
    const tower = w.entities.get(r.ok ? r.id! : (0 as never)) as StructureEntity;
    const g = w.economy.ATT.gold;
    applyDamage(w, tower, 1000, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    expect(w.economy.ATT.gold).toBe(g + ECONOMY.structureBounty.tower);
    const seg = [...w.entities.values()].find(
      (e) => e.kind === 'Structure' && e.type === 'map_wall',
    ) as StructureEntity;
    applyDamage(w, seg, 5000, { id: 0, side: 'ATT', x: 0, z: 0 }, 'melee');
    expect(w.economy.ATT.gold).toBe(g + 40 + 15);
  });

  it('DEF earns the kill bounty for every 8 ATT units killed (no wave repel bounty)', () => {
    const w = newWorld();
    const kb = ECONOMY.defKillBounty;
    const unit = ECONOMY.unitKillBounty.DEF;
    const units = Array.from({ length: kb.every * 2 }, (_, i) =>
      spawnUnit(w, 'swordsman', 'ATT', 200, 100 + i * 2),
    );
    expect(sendWave(w, { unitIds: units.slice(0, 4).map((u) => u.id), route: 'R1' }).ok).toBe(true);
    run(w, 1);
    w.economy.DEF.incomeAcc = -1e9;
    const g = w.economy.DEF.gold;
    for (let i = 0; i < kb.every - 1; i++)
      applyDamage(w, units[i]!, 1000, { id: 0, side: 'DEF', x: 0, z: 0 }, 'melee');
    run(w, 1);
    expect(w.economy.DEF.gold).toBe(g + (kb.every - 1) * unit);
    applyDamage(w, units[kb.every - 1]!, 1000, { id: 0, side: 'DEF', x: 0, z: 0 }, 'melee');
    run(w, 1);
    expect(w.economy.DEF.gold).toBe(g + kb.every * unit + kb.gold);
    // A unit dying without a DEF killer does not count.
    applyDamage(w, units[kb.every]!, 1000, { id: 0, side: null, x: 0, z: 0 }, 'other');
    expect(w.waves.attKilled).toBe(kb.every);
  });

  it('resets per round; the opponent sees the spent fraction in quarters', () => {
    const w = newWorld();
    expect(spentQuarter(w, 'ATT')).toBe(0);
    spend(w, 'ATT', 300); // 300 / 800 = 0.375
    expect(spentFraction(w, 'ATT')).toBeCloseTo(0.375);
    expect(enemySpentLabel(w, 'DEF')).toBe('25–50 %');
    run(w, secondsToTicks(20)); // +200 earned → 300 / 1000
    expect(spentQuarter(w, 'ATT')).toBe(1);
    spend(w, 'ATT', 500); // 800 / 1000
    expect(spentQuarter(w, 'ATT')).toBe(3);
    resetEconomies(w);
    expect(w.economy.ATT).toEqual({ gold: 800, incomeAcc: 0, spent: 0, earned: 0 });
    expect(w.economy.DEF.gold).toBe(1200);
  });
});

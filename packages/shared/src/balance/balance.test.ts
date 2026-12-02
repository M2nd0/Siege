import { describe, expect, it } from 'vitest';
import {
  ABILITIES,
  BALANCE,
  ECONOMY,
  GLOBAL,
  PLACEMENT_ZONES,
  STRUCTURE_STATS,
  UNIT_STATS,
  VS_TYPE_MULT,
} from './index';
import { BUILT_STRUCTURE_TYPES, UNIT_TYPES } from '../entityTypes';
import { Zone } from '../maps/types';

/** Replaces every leaf by its type name; arrays by the shape of their elements. */
function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.length === 0 ? [] : [shape(v[0])];
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, shape(x)]),
    );
  }
  return v === null ? 'null' : typeof v;
}

describe('balance config (TECH_PLAN §6)', () => {
  it('has the expected shape', () => {
    expect(shape(BALANCE)).toMatchSnapshot();
  });

  it('contains every value from §6.1 and §6.2', () => {
    expect([GLOBAL.prepSeconds, GLOBAL.battleSeconds, GLOBAL.overtimeSeconds]).toEqual([
      45, 360, 30,
    ]);
    expect(GLOBAL.breachBonusSeconds).toBe(180);
    expect(ECONOMY.defKillBounty).toEqual({ every: 8, gold: 25 });
    expect([GLOBAL.waveSendCooldown, GLOBAL.maxWaveSize, GLOBAL.maxAttackerPop]).toEqual([
      8, 24, 140,
    ]);
    expect(GLOBAL.maxDefenderGuards).toBe(40);
    expect([GLOBAL.respawnBase, GLOBAL.respawnPerDeath, GLOBAL.respawnMax]).toEqual([12, 2, 20]);
    expect(ECONOMY.startBudget).toEqual({ ATT: 800, DEF: 1200 });
    expect(ECONOMY.passiveIncome).toEqual({ ATT: 10, DEF: 3 });
    expect(ECONOMY.structureBounty).toMatchObject({ wall: 15, tower: 40, gate: 60 });
    expect(ECONOMY.rebuildGate).toEqual({ cost: 250, seconds: 8 });
  });

  it('has stats for every unit and built structure type', () => {
    for (const t of UNIT_TYPES) expect(UNIT_STATS[t].hp).toBeGreaterThan(0);
    for (const t of BUILT_STRUCTURE_TYPES) {
      expect(STRUCTURE_STATS[t].cost).toBeGreaterThan(0);
      expect(PLACEMENT_ZONES[t]).toBeGreaterThan(0);
    }
    expect(PLACEMENT_ZONES.burningOil).toBe(Zone.WALL);
    expect(PLACEMENT_ZONES.reinforcementGate & Zone.CORE).toBe(0);
    expect(VS_TYPE_MULT.ram?.map_wall).toBe(0.4);
    expect(VS_TYPE_MULT.ballista?.siegeTower).toBe(2);
    expect(STRUCTURE_STATS.trapdoor.trap?.charges).toBe(3);
    expect(ABILITIES.fireRain).toMatchObject({ cost: 350, cooldown: 60, radius: 8 });
  });
});

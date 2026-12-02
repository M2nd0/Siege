import { describe, expect, it } from 'vitest';
import {
  ABILITIES,
  BALANCE,
  BUILDINGS,
  CAMP,
  ECONOMY,
  GLOBAL,
  PLACEMENT_ZONES,
  STRUCTURE_STATS,
  UNIT_STATS,
  VS_TYPE_MULT,
} from './index';
import { BUILDING_TYPES, BUILT_STRUCTURE_TYPES, UNIT_TYPES } from '../entityTypes';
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
      90, 600, 30,
    ]);
    expect(GLOBAL.breachBonusSeconds).toBe(120);
    expect(ECONOMY.defKillBounty).toEqual({ every: 8, gold: 25 });
    expect([GLOBAL.waveSendCooldown, GLOBAL.maxWaveSize, GLOBAL.maxAttackerPop]).toEqual([
      8, 24, 140,
    ]);
    expect(GLOBAL.maxDefenderGuards).toBe(40);
    expect([GLOBAL.respawnBase, GLOBAL.respawnPerDeath, GLOBAL.respawnMax]).toEqual([12, 2, 20]);
    expect(ECONOMY.startBudget).toEqual({ ATT: 600, DEF: 900 });
    expect(ECONOMY.passiveIncome).toEqual({ ATT: 2, DEF: 1 });
    expect(ECONOMY.structureBounty).toMatchObject({ wall: 15, tower: 40, gate: 60 });
    expect(ECONOMY.rebuildWall).toEqual({ cost: 250, seconds: 12 });
    expect(ECONOMY.barricade).toEqual({ hp: 1200, cost: 200, seconds: 8 });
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

  it('contains every v1.1 table (CHANGES_v1_1 §2, §3, §4, §6)', () => {
    const row = (t: keyof typeof BUILDINGS) => {
      const d = BUILDINGS[t];
      return [d.cost, d.buildSeconds, d.hp, d.footprint[0], d.income, d.limit];
    };
    expect(row('supplyCamp')).toEqual([120, 10, 900, 4, 6, 6]);
    expect(row('lumberCamp')).toEqual([160, 12, 700, 4, 10, 4]);
    expect(row('treasury')).toEqual([180, 12, 1200, 4, 5, 4]);
    expect(row('market')).toEqual([140, 10, 700, 4, 7, 3]);
    expect(row('siegeWorkshop')).toEqual([250, 18, 1400, 6, 0, 0]);
    expect(row('greatWorkshop')).toEqual([300, 20, 1600, 6, 0, 0]);
    expect(BUILDINGS.shrine.requires).toBe('archeryRange');
    expect(BUILDINGS.mageTower.requires).toBe('forge');
    expect(BUILDINGS.warCamp).toMatchObject({ start: true, destructible: false });
    expect(BUILDINGS.guardhouse).toMatchObject({ start: true, hp: 2000 });
    for (const t of BUILDING_TYPES) {
      expect(STRUCTURE_STATS[t].hp).toBe(BUILDINGS[t].hp);
      expect(BUILDINGS[t].zones).toBeGreaterThan(0);
    }
    expect([ECONOMY.econDiminish, ECONOMY.queueMaxPerBuilding]).toEqual([0.85, 10]);
    expect([ECONOMY.economyBuildingBounty, ECONOMY.attBuildingBounty]).toEqual([60, 40]);
    expect([ECONOMY.battleSellRefund, ECONOMY.sellBlockedAfterHit]).toEqual([0.5, 5]);
    expect(CAMP).toMatchObject({ baseDamageMult: 0.4, watchRange: 18, alarmCooldown: 10 });
    expect([STRUCTURE_STATS.map_gate.hp, STRUCTURE_STATS.map_inner_gate.hp]).toEqual([8000, 5000]);
    expect(STRUCTURE_STATS.gate.hp).toBe(2500);
    expect(ECONOMY.repairPauseOnHit).toBe(10);
    expect(ECONOMY.battleRepairCapFrac).toBe(0.6);
    expect([ECONOMY.gateRepairCostMult, ECONOMY.wallRepairCostMult]).toEqual([3, 1.5]);
    expect(ECONOMY.barricade).toEqual({ hp: 1200, cost: 200, seconds: 8 });
    expect(ECONOMY.rebuildWall).toEqual({ cost: 250, seconds: 12 });
  });
});

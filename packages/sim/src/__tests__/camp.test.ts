import { describe, expect, it } from 'vitest';
import { useLegacyBuildTimes } from './legacyBuild';
import { CAMP, UNIT_STATS } from '@siege/shared';
import { finalDamage } from '../combat/damage';
import { filterEventsFor } from '../match/eventFilter';
import { inAttBase } from '../structures/camp';
import { spawnUnit } from '../units/spawn';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { applyDamage } from '../combat/damage';
import { heroStub, newWorld, placeNear, run } from './helpers';

const techWorld = (): World => {
  const w = newWorld(1, true);
  w.phase = 'PREP';
  w.economy.ATT.gold = 10_000;
  w.economy.DEF.gold = 10_000;
  return w;
};

const warCamp = (w: World): StructureEntity =>
  [...w.entities.values()].find(
    (e): e is StructureEntity => e.kind === 'Structure' && e.type === 'warCamp',
  )!;

const src = (side: 'ATT' | 'DEF') => ({
  id: 0 as const,
  side,
  damage: 100,
  vsStructures: 1,
  vsUnits: 1,
  x: 0,
  z: 0,
});

useLegacyBuildTimes();

describe('C2-3 camp protection (v1.1 §5.3)', () => {
  it('base-zone ATT buildings take ×0.4 damage from DEF; forward-zone buildings full damage', () => {
    const w = techWorld();
    const camp = placeNear(w, 'supplyCamp', 'ATT', 225, 110);
    const lumber = placeNear(w, 'lumberCamp', 'ATT', 190, 100);
    expect(inAttBase(w, camp)).toBe(true);
    expect(inAttBase(w, lumber)).toBe(false);
    expect(finalDamage(w, camp, src('DEF'))).toBeCloseTo(100 * CAMP.baseDamageMult);
    expect(finalDamage(w, lumber, src('DEF'))).toBeCloseTo(100);
    // Neutral damage is not reduced.
    expect(finalDamage(w, camp, { ...src('DEF'), side: null } as never)).toBeCloseTo(100);
  });

  it('camp watch shoots DEF units in range (12 dmg / 1.2 s), the hero first', () => {
    const w = techWorld();
    w.phase = 'BATTLE';
    const wc = warCamp(w);
    const g = spawnUnit(w, 'footman', 'DEF', wc.rect.x0 - 8, wc.pos.z);
    const far = spawnUnit(w, 'footman', 'DEF', wc.rect.x0 - 30, wc.pos.z);
    run(w, 2);
    const hp0 = UNIT_STATS.footman.hp;
    expect(hp0 - g.hp).toBeCloseTo(CAMP.watchDamage * (1 - g.armor), 5);
    expect(far.hp).toBe(hp0);
    // Next shot after 1.2 s.
    run(w, Math.round(CAMP.watchInterval * 20) - 1);
    expect(hp0 - g.hp).toBeCloseTo(2 * CAMP.watchDamage * (1 - g.armor), 5);
    // A DEF hero in range is shot before units.
    const h = heroStub(w, 'knight', 'DEF', wc.rect.x0 - 10, wc.pos.z + 2);
    const hhp = h.hp;
    run(w, Math.round(CAMP.watchInterval * 20) + 2);
    expect(h.hp).toBeLessThan(hhp);
  });

  it('no camp watch from construction sites or outside BATTLE/OVERTIME', () => {
    const w = techWorld();
    const wc = warCamp(w);
    const g = spawnUnit(w, 'footman', 'DEF', wc.rect.x0 - 8, wc.pos.z);
    run(w, 30); // PREP
    expect(g.hp).toBe(UNIT_STATS.footman.hp);
    w.phase = 'BATTLE';
    const site = placeNear(w, 'armory', 'ATT', 220, 100);
    expect(site.construction).not.toBeNull();
    const g2 = spawnUnit(w, 'footman', 'DEF', site.pos.x, site.rect.z0 - 6);
    // Out of War Camp range, next to the construction site only.
    expect(Math.hypot(g2.pos.x - wc.pos.x, g2.pos.z - wc.pos.z)).toBeGreaterThan(
      CAMP.watchRange + 4,
    );
    run(w, 20);
    expect(g2.hp).toBe(UNIT_STATS.footman.hp);
  });

  it('alarm: DEF damage to an ATT building emits camp_alarm at most once per 10 s, ATT only', () => {
    const w = techWorld();
    w.phase = 'BATTLE';
    const camp = placeNear(w, 'supplyCamp', 'ATT', 225, 110);
    const ev: { t: string }[] = [];
    const hitIt = () => {
      applyDamage(w, camp, 5, { id: 0, side: 'DEF', x: 0, z: 0 }, 'melee');
      ev.push(...w.events.splice(0));
    };
    hitIt();
    hitIt();
    expect(ev.filter((e) => e.t === 'camp_alarm')).toHaveLength(1);
    w.tick += CAMP.alarmCooldown * 20;
    hitIt();
    expect(ev.filter((e) => e.t === 'camp_alarm')).toHaveLength(2);
    // ATT damage to its own building or neutral damage: no alarm.
    w.tick += CAMP.alarmCooldown * 20;
    applyDamage(w, camp, 5, { id: 0, side: null, x: 0, z: 0 }, 'other');
    expect(w.events.some((e) => e.t === 'camp_alarm')).toBe(false);
    const alarm = { t: 'camp_alarm', id: camp.id, x: 0, z: 0 } as const;
    expect(filterEventsFor([alarm], 0, 'ATT', new Set(), new Set())).toHaveLength(1);
    expect(filterEventsFor([alarm], 1, 'DEF', new Set(), new Set())).toHaveLength(0);
  });
});

import { describe, expect, it } from 'vitest';
import { GLOBAL, WAVES } from '@siege/shared';
import { bannersFor } from '../waves/banner';
import {
  buyUnits,
  cancelWave,
  getWave,
  redirectWave,
  saveTemplate,
  sendWave,
} from '../waves/waves';
import { spawnUnit } from '../units/spawn';
import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks, TICK_DT } from '../time';
import { finishQueues, newWorld, run } from './helpers';
import type { EntityId } from '@siege/shared';

function rich(): World {
  const w = newWorld(21);
  w.economy.ATT.gold = 100000;
  return w;
}

const idsOf = (w: World, n: number, type: UnitEntity['type'] = 'swordsman') => {
  const out: EntityId[] = [];
  for (let left = n; left > 0;) {
    const k = Math.min(10, left);
    const r = buyUnits(w, type, k);
    if (!r.ok) throw new Error(r.reason);
    out.push(...finishQueues(w));
    left -= k;
  }
  return out;
};

describe('waves (TECH_PLAN §5.7)', () => {
  it('buying stages idle units in the deploy zone; the population limit holds', () => {
    const w = rich();
    const ids = idsOf(w, 10);
    const dz = w.map.def.deployZone;
    for (const id of ids) {
      const u = w.entities.get(id) as UnitEntity;
      expect(u.waveId).toBe(0);
      expect(u.move.mode).toBe('idle');
      expect(u.pos.x).toBeGreaterThanOrEqual(dz.x0);
      expect(u.pos.x).toBeLessThan(dz.x1);
    }
    idsOf(w, 40, 'ram'); // 10 + 120 = 130 pop
    expect(buyUnits(w, 'swordsman', 11)).toEqual({ ok: false, reason: 'pop_limit' });
    expect(buyUnits(w, 'troll', 1).ok).toBe(false);
    expect(w.economy.ATT.gold).toBe(100000 - 300 - 40 * 250);
  });

  it('a 25-unit wave is rejected, a 24-unit wave is sent', () => {
    const w = rich();
    const ids = idsOf(w, 25);
    expect(sendWave(w, { unitIds: ids, route: 'R1' })).toEqual({
      ok: false,
      reason: 'wave_too_large',
    });
    expect(sendWave(w, { unitIds: ids.slice(0, GLOBAL.maxWaveSize), route: 'R1' }).ok).toBe(true);
  });

  it('a second send within 8 s is rejected', () => {
    const w = rich();
    const ids = idsOf(w, 4);
    expect(sendWave(w, { unitIds: ids.slice(0, 2), route: 'R1' }).ok).toBe(true);
    run(w, secondsToTicks(GLOBAL.waveSendCooldown) - 1);
    expect(sendWave(w, { unitIds: ids.slice(2), route: 'R1' })).toEqual({
      ok: false,
      reason: 'cooldown',
    });
    run(w, 1);
    expect(sendWave(w, { unitIds: ids.slice(2), route: 'R1' }).ok).toBe(true);
  });

  it('PREP only stages; R3 needs a sapper; units already in a wave cannot be re-sent', () => {
    const w = rich();
    const ids = idsOf(w, 2);
    w.phase = 'PREP';
    expect(sendWave(w, { unitIds: ids, route: 'R1' })).toEqual({ ok: false, reason: 'phase' });
    w.phase = 'BATTLE';
    expect(sendWave(w, { unitIds: ids, route: 'R3' })).toEqual({
      ok: false,
      reason: 'tunnel_needs_sapper',
    });
    expect(sendWave(w, { unitIds: ids, route: 'R1' }).ok).toBe(true);
    run(w, secondsToTicks(9));
    expect(sendWave(w, { unitIds: ids, route: 'R1' })).toEqual({ ok: false, reason: 'units' });
  });

  it('templates: 6 slots, a send takes idle units and buys the missing ones', () => {
    const w = rich();
    expect(saveTemplate(w, 0, 6, { units: { archer: 1 }, route: 'R1', target: 'core' }).ok).toBe(
      false,
    );
    expect(
      saveTemplate(w, 0, 0, { units: { swordsman: 25 }, route: 'R1', target: 'core' }).ok,
    ).toBe(false);
    expect(
      saveTemplate(w, 0, 2, { units: { swordsman: 3, archer: 2 }, route: 'R2', target: 'core' }).ok,
    ).toBe(true);
    const staged = idsOf(w, 2);
    const g = w.economy.ATT.gold;
    const r = sendWave(w, { templateSlot: 2, player: 0 });
    expect(r.ok).toBe(true);
    const wave = getWave(w, r.ok ? (r.id as number) : 0)!;
    expect(wave.route).toBe('R2');
    expect(wave.unitIds).toHaveLength(5);
    expect(wave.unitIds).toEqual(expect.arrayContaining(staged));
    expect(g - w.economy.ATT.gold).toBe(30 + 2 * 35);
    expect(w.waves.templates[0]).toHaveLength(WAVES.templateSlots);
  });

  it('redirect stops the wave for 3 s, then it follows the new route', () => {
    const w = rich();
    const ids = idsOf(w, 3);
    const r = sendWave(w, { unitIds: ids, route: 'R1' });
    run(w, secondsToTicks(3));
    const waveId = r.ok ? (r.id as number) : 0;
    expect(redirectWave(w, waveId, 'R2', 'core').ok).toBe(true);
    const units = ids.map((id) => w.entities.get(id) as UnitEntity);
    let movedAt = -1;
    const start = w.tick;
    for (let t = 0; t < secondsToTicks(5) && movedAt < 0; t++) {
      run(w, 1);
      if (units.some((u) => Math.hypot(u.vel.x, u.vel.z) > 0.5)) movedAt = w.tick;
    }
    expect((movedAt - start) * TICK_DT).toBeGreaterThanOrEqual(GLOBAL.redirectDelay);
    expect((movedAt - start) * TICK_DT).toBeLessThan(GLOBAL.redirectDelay + 0.2);
    expect(getWave(w, waveId)!.route).toBe('R2');
    expect(units.every((u) => u.move.route === 'R2')).toBe(true);
  });

  it('cancel stops for 3 s, then the units return to the deploy zone as idle units', () => {
    const w = rich();
    const ids = idsOf(w, 2);
    const r = sendWave(w, { unitIds: ids, route: 'R1' });
    run(w, secondsToTicks(6));
    expect(cancelWave(w, r.ok ? (r.id as number) : 0).ok).toBe(true);
    run(w, secondsToTicks(2.9));
    const u = w.entities.get(ids[0]!) as UnitEntity;
    expect(u.waveId).not.toBe(0);
    run(w, secondsToTicks(20));
    expect(u.waveId).toBe(0);
    expect(u.pos.x).toBeGreaterThan(w.map.def.deployZone.x0 - 7);
  });

  it('banner appears 5 s ± 0.2 s before the leader is first visible to DEF', () => {
    const w = newWorld(22);
    const u = spawnUnit(w, 'swordsman', 'ATT', 230.5, 128.5);
    const r = sendWave(w, { unitIds: [u.id], route: 'R1' });
    expect(r.ok).toBe(true);
    let banner = -1;
    let visible = -1;
    for (let t = 0; t < secondsToTicks(40) && visible < 0; t++) {
      const ev = run(w, 1);
      if (banner < 0 && ev.some((e) => e.t === 'wave_incoming')) banner = w.tick;
      if (w.vis.isVisible('DEF', u.pos.x, u.pos.z)) visible = w.tick;
    }
    expect(banner).toBeGreaterThan(0);
    expect(visible).toBeGreaterThan(banner);
    expect(Math.abs((visible - banner) * TICK_DT - WAVES.bannerLeadSeconds)).toBeLessThanOrEqual(
      0.2,
    );
    expect(bannersFor(w)).toHaveLength(1);
  });
});

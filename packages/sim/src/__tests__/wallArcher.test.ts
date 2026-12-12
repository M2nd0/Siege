import { UNIT_STATS } from '@siege/shared';
import { describe, expect, it } from 'vitest';
import { newWorld, structuresOfType } from './helpers';
import { buyWallArcher } from '../units/wallArcher';
import { liveGuards } from '../units/guards';
import { applyDamage } from '../combat/damage';
import { isValidTarget } from '../combat/targeting';
import { spawnUnit } from '../units/spawn';
import { destroyStructure } from '../structures/structures';
import { toEntityId, type EntityId } from '@siege/shared';
import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';

function defWall(w: World) {
  const wall = structuresOfType(w, 'map_wall').find((s) => s.side === 'DEF');
  if (!wall) throw new Error('no DEF map wall');
  return wall;
}

const archersOn = (w: World, wallId: EntityId): UnitEntity[] =>
  [...w.entities.values()].filter(
    (e): e is UnitEntity => e.kind === 'Unit' && e.alive && e.anchorId === wallId,
  );

describe('wall archer (defender, one per wall segment)', () => {
  it('costs 300 gold and stands on the wall, one per segment', () => {
    const w = newWorld(1);
    w.phase = 'BATTLE';
    w.economy.DEF.gold = 1000;
    const wall = defWall(w);
    const r = buyWallArcher(w, wall.id);
    expect(r.ok).toBe(true);
    expect(w.economy.DEF.gold).toBe(1000 - UNIT_STATS.wallArcher.cost);
    const [a] = archersOn(w, wall.id);
    expect(a).toBeDefined();
    expect(a!.type).toBe('wallArcher');
    expect(a!.side).toBe('DEF');
    expect(a!.layer).toBe(1); // map walls have a wall-walk
    expect(buyWallArcher(w, wall.id)).toEqual({ ok: false, reason: 'has_archer' });
    expect(w.economy.DEF.gold).toBe(1000 - UNIT_STATS.wallArcher.cost);
  });

  it('is refused without gold and for a non-wall target', () => {
    const w = newWorld(1);
    w.phase = 'PREP';
    w.economy.DEF.gold = 100;
    expect(buyWallArcher(w, defWall(w).id)).toEqual({ ok: false, reason: 'gold' });
    const gate = structuresOfType(w, 'map_gate')[0];
    expect(gate && buyWallArcher(w, gate.id)).toEqual({ ok: false, reason: 'type' });
    expect(buyWallArcher(w, toEntityId(999999))).toEqual({ ok: false, reason: 'not_found' });
  });

  it('is immortal, untargetable and not counted as a guard', () => {
    const w = newWorld(1);
    w.phase = 'BATTLE';
    w.economy.DEF.gold = 1000;
    const wall = defWall(w);
    const guards = liveGuards(w);
    buyWallArcher(w, wall.id);
    const [a] = archersOn(w, wall.id);
    expect(liveGuards(w)).toBe(guards);
    applyDamage(w, a!, 999, { id: 0, side: 'ATT', x: a!.pos.x, z: a!.pos.z }, 'melee');
    expect(a!.alive).toBe(true);
    expect(a!.hp).toBe(UNIT_STATS.wallArcher.hp);
    const att = spawnUnit(w, 'swordsman', 'ATT', a!.pos.x + 2, a!.pos.z);
    expect(isValidTarget(w, att, a)).toBe(false);
  });

  it('dies when its wall segment falls', () => {
    const w = newWorld(1);
    w.phase = 'BATTLE';
    w.economy.DEF.gold = 1000;
    const wall = defWall(w);
    buyWallArcher(w, wall.id);
    const [a] = archersOn(w, wall.id);
    destroyStructure(w, wall, 'ATT', 'melee');
    expect(wall.rubble).toBe(true);
    expect(a!.alive).toBe(false);
    expect(archersOn(w, wall.id)).toHaveLength(0);
  });
});

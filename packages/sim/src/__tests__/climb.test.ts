import { describe, expect, it } from 'vitest';
import { CellFlag, SIEGE_TOWER } from '@siege/shared';
import { applyDamage } from '../combat/damage';
import { spawnUnit } from '../units/spawn';
import { sendWave } from '../waves/waves';
import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { newWorld, run } from './helpers';

function inCourtyard(w: World, u: UnitEntity): boolean {
  const c = Math.floor(u.pos.z) * w.map.size + Math.floor(u.pos.x);
  return u.layer === 0 && (w.map.cellFlags[c]! & CellFlag.INSIDE_OUTER) !== 0;
}

const climbLinks = (w: World, ownerId: number) =>
  w.nav.links.filter((l) => l !== null && l.ownerId === ownerId);

describe('ladders and siege towers (TECH_PLAN §5.6)', () => {
  it('R2 wave with 2 ladder bearers climbs onto the wall-walk and descends the stairs', () => {
    const w = newWorld(3);
    const units = [
      spawnUnit(w, 'ladderBearer', 'ATT', 54.5, 118.5),
      spawnUnit(w, 'ladderBearer', 'ATT', 55.5, 120.5),
      ...[0, 1, 2, 3].map((i) => spawnUnit(w, 'swordsman', 'ATT', 53.5 + i, 122.5)),
    ];
    const r = sendWave(w, { unitIds: units.map((u) => u.id), route: 'R2', target: 'core' });
    expect(r.ok).toBe(true);
    const ladders: number[] = [];
    const wasOnWall = new Set<number>();
    let descended: UnitEntity | null = null;
    for (let t = 0; t < 20 * 120 && !descended; t++) {
      for (const e of run(w, 1)) if (e.t === 'ladder_placed') ladders.push(e.id);
      for (const u of units) {
        if (!u.alive) continue;
        if (u.layer === 1) wasOnWall.add(u.id);
        if (wasOnWall.has(u.id) && inCourtyard(w, u)) descended = u;
      }
    }
    expect(ladders.length).toBe(2);
    expect(wasOnWall.size).toBeGreaterThan(0);
    expect(descended).not.toBeNull();
    // It came down a stair, not through a breached wall.
    const N = w.map.size;
    const stairs = w.map.stairs.map((s) => ({
      x: (s.ground % N) + 0.5,
      z: Math.floor(s.ground / N) + 0.5,
    }));
    expect(stairs.some((s) => Math.hypot(s.x - descended!.pos.x, s.z - descended!.pos.z) < 8)).toBe(
      true,
    );
    expect([...w.entities.values()].some((e) => e.kind === 'Structure' && e.rubble)).toBe(false);
  });

  it('destroying a ladder removes its links', () => {
    const w = newWorld(4);
    const b = spawnUnit(w, 'ladderBearer', 'ATT', 56.5, 126.5);
    expect(sendWave(w, { unitIds: [b.id], route: 'R2' }).ok).toBe(true);
    let ladderId = 0;
    for (let t = 0; t < 600 && !ladderId; t++) {
      for (const e of run(w, 1)) if (e.t === 'ladder_placed') ladderId = e.id;
    }
    expect(ladderId).toBeGreaterThan(0);
    expect(climbLinks(w, ladderId)).toHaveLength(2);
    const ladder = w.entities.get(ladderId as never)!;
    expect(ladder.kind === 'Structure' && ladder.type).toBe('ladder');
    applyDamage(w, ladder as never, 1000, { id: 0, side: 'DEF', x: 0, z: 0 }, 'projectile');
    expect(climbLinks(w, ladderId)).toHaveLength(0);
  });

  it('a siege tower docks at the moat edge; its ramp lets 2 units/s up; destruction drops them', () => {
    const w = newWorld(5);
    const tower = spawnUnit(w, 'siegeTower', 'ATT', 172.5, 128.5);
    const inf = Array.from({ length: 10 }, (_, i) =>
      spawnUnit(w, 'swordsman', 'ATT', 174.5 + (i % 5), 124.5 + Math.floor(i / 5) * 6),
    );
    expect(sendWave(w, { unitIds: [tower.id, ...inf.map((u) => u.id)], route: 'R1' }).ok).toBe(
      true,
    );
    let docked = false;
    const entries: number[] = [];
    const onLink = new Set<number>();
    let fell = false;
    for (let t = 0; t < 20 * 90; t++) {
      const ev = run(w, 1);
      if (ev.some((e) => e.t === 'tower_docked' && e.id === tower.id)) docked = true;
      for (const u of inf) {
        const l = u.move.link ? w.nav.links[u.move.link.linkId] : null;
        if (l && l.ownerId === tower.id && !onLink.has(u.id)) {
          onLink.add(u.id);
          entries.push(w.tick);
        }
      }
      if (entries.length >= 4 && !fell) {
        // Destroy the tower while units are on the ramp.
        const climbing = inf.filter((u) => u.move.link);
        if (climbing.length > 0) {
          const hp = climbing.map((u) => u.hp);
          applyDamage(w, tower, tower.hp, { id: 0, side: 'DEF', x: 0, z: 0 }, 'projectile');
          expect(climbLinks(w, tower.id)).toHaveLength(0);
          climbing.forEach((u, i) => {
            expect(u.move.link).toBeNull();
            expect(u.layer).toBe(0);
            expect(u.hp).toBeCloseTo(hp[i]! - SIEGE_TOWER.fallDamage);
          });
          fell = true;
          break;
        }
      }
    }
    expect(docked).toBe(true);
    // Dock point touches the moat edge (east moat x 152–158, tower radius 2.5).
    expect(tower.pos.x - tower.radius).toBeGreaterThan(157.5);
    expect(tower.pos.x - tower.radius).toBeLessThan(160);
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i]! - entries[i - 1]!).toBeGreaterThanOrEqual(10); // ≤ 2 units/s
    }
    expect(fell).toBe(true);
  });
});

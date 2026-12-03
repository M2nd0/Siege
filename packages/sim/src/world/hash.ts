import type { World } from './world';

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);

/** FNV-1a over the bits of every number fed in. */
class Hasher {
  h = 0x811c9dc5;
  int(n: number): void {
    let h = this.h ^ (n & 0xff);
    h = Math.imul(h, 0x01000193);
    h ^= (n >>> 8) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (n >>> 16) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (n >>> 24) & 0xff;
    this.h = Math.imul(h, 0x01000193);
  }
  num(x: number): void {
    f64[0] = x;
    this.int(u32[0]!);
    this.int(u32[1]!);
  }
}

const KIND: Record<string, number> = {
  Unit: 1,
  Structure: 2,
  Projectile: 3,
  Hero: 4,
  AreaEffect: 5,
};

/** Deterministic hash of the simulation state (determinism tests, TECH_PLAN §4). */
export function stateHash(world: World): number {
  const h = new Hasher();
  h.int(world.tick);
  h.int(world.rng.getState());
  h.int(world.entities.size);
  for (const side of ['ATT', 'DEF'] as const) {
    h.int(world.economy[side].gold);
    h.num(world.economy[side].incomeAcc);
  }
  h.num(world.tunnel.head);
  h.int(world.waves.list.length);
  for (const e of world.entities.values()) {
    h.int(e.id);
    h.int(KIND[e.kind] ?? 0);
    h.int(e.layer);
    h.num(e.hp);
    h.num(e.pos.x);
    h.num(e.pos.y);
    h.num(e.pos.z);
    h.num(e.rot);
    if (e.kind === 'Unit') {
      h.num(e.vel.x);
      h.num(e.vel.z);
      h.int(e.combat.targetId);
      h.int(e.combat.nextAttackTick);
      h.int(e.orders.length);
      if (e.orders[0]) h.int(e.orders[0].id);
    } else if (e.kind === 'Hero') {
      h.num(e.body.vy);
      h.num(e.body.time);
      h.int(e.hc.nextAttackTick);
      h.int(e.hc.readyQ);
      h.int(e.hc.readyE);
      h.int(e.hc.readyR);
    }
  }
  return h.h >>> 0;
}

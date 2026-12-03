import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { ORDERS } from '@siege/shared';
import { TICK_DT } from '../time';

export interface Violation {
  tick: number;
  rule: 'blockedCell' | 'overlap' | 'noProgress' | 'engaging' | 'queue';
  detail: string;
}

/**
 * Per-tick invariants (UNIT_CONTROL v1.2 D4), observed from outside the movement code so the
 * same checks run against old and new behaviour. Test builds only.
 *  - no unit inside a cell that is blocked for it,
 *  - no overlap > 40 % of the smaller radius for longer than 1 s,
 *  - no unit in a moving order without progress for more than 3 s.
 *  - no unit `engaging` (holding a target) without an attack for more than 2 s while it is not
 *    getting anywhere (moved < 0.5 m); an ordered attacker waiting for a melee slot (C4) is in
 *    an explicit waiting state and does not count,
 *  - no order queue longer than `ORDERS.maxQueue`.
 */
export class InvariantMonitor {
  readonly violations: Violation[] = [];
  private readonly overlapSince = new Map<number, number>();
  private readonly anchor = new Map<number, { x: number; z: number; tick: number }>();
  private readonly reported = new Set<string>();
  private readonly engage = new Map<number, { x: number; z: number; tick: number }>();

  constructor(
    private readonly world: World,
    private readonly units: readonly UnitEntity[],
  ) {}

  private report(rule: Violation['rule'], key: string, detail: string): void {
    if (this.reported.has(key)) return;
    this.reported.add(key);
    if (this.violations.length < 200) this.violations.push({ tick: this.world.tick, rule, detail });
  }

  step(): void {
    const w = this.world;
    const nav = w.nav;
    const now = w.tick;
    const us = this.units;
    const seen = new Set<number>();
    for (let i = 0; i < us.length; i++) {
      const a = us[i]!;
      if (!a.alive || a.move.link) continue;
      const node = nav.nodeAt(a.layer, a.pos.x, a.pos.z);
      if (!nav.isOpen(node, a.side)) {
        this.report(
          'blockedCell',
          `b${a.id}`,
          `unit ${a.id} inside blocked cell at (${a.pos.x.toFixed(1)}, ${a.pos.z.toFixed(1)})`,
        );
      }
      for (let j = i + 1; j < us.length; j++) {
        const b = us[j]!;
        if (!b.alive || b.layer !== a.layer || b.move.link) continue;
        const dx = a.pos.x - b.pos.x;
        if (dx > 3 || dx < -3) continue;
        const dz = a.pos.z - b.pos.z;
        const minR = Math.min(a.radius, b.radius);
        const o = (a.radius + b.radius - Math.hypot(dx, dz)) / minR;
        const key = a.id * 100000 + b.id;
        if (o > 0.4) {
          seen.add(key);
          const since = this.overlapSince.get(key);
          if (since === undefined) this.overlapSince.set(key, now);
          else if ((now - since) * TICK_DT > 1) {
            this.report(
              'overlap',
              `o${key}`,
              `units ${a.id}/${b.id} overlap ${(o * 100).toFixed(0)} % for > 1 s at (${a.pos.x.toFixed(1)}, ${a.pos.z.toFixed(1)})`,
            );
          }
        }
      }
      const m = a.move.mode;
      // Engaged units stand still on purpose (attacking / being attacked).
      const engaged = a.combat.targetId !== 0 || now - a.combat.lastAttackTick < 40;
      const moving = (m === 'path' || m === 'goal') && !engaged && !a.move.queued;
      const anc = this.anchor.get(a.id);
      if (!moving || !anc || Math.hypot(a.pos.x - anc.x, a.pos.z - anc.z) > 0.5) {
        this.anchor.set(a.id, { x: a.pos.x, z: a.pos.z, tick: now });
      } else if ((now - anc.tick) * TICK_DT > 3) {
        this.report(
          'noProgress',
          `p${a.id}@${anc.tick}`,
          `unit ${a.id} moving without progress for > 3 s at (${a.pos.x.toFixed(1)}, ${a.pos.z.toFixed(1)})`,
        );
        this.anchor.set(a.id, { x: a.pos.x, z: a.pos.z, tick: now });
      }
    }
    for (const a of us) {
      if (!a.alive) continue;
      if (a.orders.length > ORDERS.maxQueue) {
        this.report('queue', `q${a.id}`, `unit ${a.id} has ${a.orders.length} queued orders`);
      }
      const c = a.combat;
      const waiting = c.forced && c.slotTargetId === c.targetId && c.slotRing < 0;
      const eng = this.engage.get(a.id);
      if (
        c.targetId === 0 ||
        waiting ||
        now - c.lastAttackTick <= 40 ||
        !eng ||
        Math.hypot(a.pos.x - eng.x, a.pos.z - eng.z) > 0.5
      ) {
        this.engage.set(a.id, { x: a.pos.x, z: a.pos.z, tick: now });
      } else if ((now - eng.tick) * TICK_DT > 2) {
        this.report(
          'engaging',
          `e${a.id}@${eng.tick}`,
          `unit ${a.id} engaging ${c.targetId} without an attack for > 2 s at (${a.pos.x.toFixed(1)}, ${a.pos.z.toFixed(1)})`,
        );
        this.engage.set(a.id, { x: a.pos.x, z: a.pos.z, tick: now });
      }
    }
    for (const k of this.overlapSince.keys()) if (!seen.has(k)) this.overlapSince.delete(k);
  }
}

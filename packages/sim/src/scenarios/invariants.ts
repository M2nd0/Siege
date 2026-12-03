import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { TICK_DT } from '../time';

export interface Violation {
  tick: number;
  rule: 'blockedCell' | 'overlap' | 'noProgress';
  detail: string;
}

/**
 * Per-tick invariants (UNIT_CONTROL v1.2 D4), observed from outside the movement code so the
 * same checks run against old and new behaviour. Test builds only.
 *  - no unit inside a cell that is blocked for it,
 *  - no overlap > 40 % of the smaller radius for longer than 1 s,
 *  - no unit in a moving order without progress for more than 3 s.
 * (Queue length and `engaging` checks belong to U2 / U4 and are added with those systems.)
 */
export class InvariantMonitor {
  readonly violations: Violation[] = [];
  private readonly overlapSince = new Map<number, number>();
  private readonly anchor = new Map<number, { x: number; z: number; tick: number }>();
  private readonly reported = new Set<string>();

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
      const moving = (m === 'path' || m === 'goal') && !engaged;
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
    for (const k of this.overlapSince.keys()) if (!seen.has(k)) this.overlapSince.delete(k);
  }
}

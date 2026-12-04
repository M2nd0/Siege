import { describe, expect, it } from 'vitest';
import { secondsToTicks } from '../time';
import { stepWorld } from '../world/step';
import { spawnUnit } from '../units/spawn';
import { moveGroup } from '../scenarios/commands';
import { toggleHold } from '../units/orderQueue';
import { newWorld } from './helpers';

describe('units never stay wedged between their own units', () => {
  it('a unit walled in by holding friendly units ghosts through them and arrives', () => {
    const w = newWorld(5);
    // Open ground east of the castle; a tight ring of Hold Position units around the mover.
    const mover = spawnUnit(w, 'swordsman', 'ATT', 236, 126);
    const ring = [];
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      ring.push(spawnUnit(w, 'swordsman', 'ATT', 236 + Math.cos(a) * 1.0, 126 + Math.sin(a) * 1.0));
    }
    toggleHold(w, ring);
    moveGroup(w, [mover], 236, 140);
    for (let t = 0; t < secondsToTicks(12); t++) stepWorld(w);
    expect(Math.hypot(mover.pos.x - 236, mover.pos.z - 140)).toBeLessThan(2);
  });
});

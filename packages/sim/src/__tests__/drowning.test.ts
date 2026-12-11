import { describe, expect, it } from 'vitest';
import { newWorld } from './helpers';
import { stepWorld } from '../world/step';
import { spawnUnit } from '../units/spawn';

describe('water kills units', () => {
  it('a unit standing in the moat dies, one on dry ground does not', () => {
    const w = newWorld(1, false, true);
    const wet = spawnUnit(w, 'swordsman', 'ATT', 71.5, 128.5); // west moat
    const dry = spawnUnit(w, 'swordsman', 'ATT', 240.5, 128.5);
    stepWorld(w);
    expect(wet.alive).toBe(false);
    expect(dry.alive).toBe(true);
  });
});

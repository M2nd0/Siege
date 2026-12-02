import { toEntityId as E, type Command } from '@siege/shared';
import { describe, expect, it } from 'vitest';
import { TUTORIAL_STEPS, TutorialDirector, type TutorialControl } from '../tutorial/director';

const mk = () => {
  const ctl: TutorialControl[] = [];
  const types: Record<number, string> = { 1: 'ladderBearer', 2: 'swordsman' };
  const d = new TutorialDirector({ typeOf: (id) => types[id] }, (c) => ctl.push(c));
  const cmd = (c: Command, ok = true) => d.feed({ k: 'cmd', cmd: c, ok });
  return { d, ctl, cmd };
};

describe('TutorialDirector (§12.4)', () => {
  it('has 9 attack and 6 defence steps', () => {
    expect(TUTORIAL_STEPS.filter((s) => s.round === 1)).toHaveLength(9);
    expect(TUTORIAL_STEPS.filter((s) => s.round === 2)).toHaveLength(6);
  });

  it('advances only on the step action', () => {
    const { d, cmd } = mk();
    d.feed({ k: 'route', route: 'R1' });
    expect(d.step?.id).toBe('camera');
    d.feed({ k: 'cam' });
    expect(d.step?.id).toBe('buy');
    cmd({ t: 'buyUnits', unitType: 'swordsman', count: 1 }, false);
    expect(d.step?.id).toBe('buy');
    cmd({ t: 'buyUnits', unitType: 'swordsman', count: 1 });
    d.feed({ k: 'route', route: 'R1' });
    cmd({ t: 'sendWave' });
    expect(d.step?.id).toBe('hero-enter');
  });

  it('pauses the sim on paused steps until Continue', () => {
    const { d, ctl, cmd } = mk();
    d.feed({ k: 'cam' });
    cmd({ t: 'buyUnits', unitType: 'swordsman', count: 1 });
    d.feed({ k: 'route', route: 'R1' });
    cmd({ t: 'sendWave' });
    expect(d.waiting).toBe(true);
    expect(ctl).toEqual(['pause']);
    d.dismiss();
    expect(d.waiting).toBe(false);
    expect(ctl).toEqual(['pause', 'resume']);
  });

  it('second wave needs route R2 and a ladder bearer', () => {
    const { d, cmd } = mk();
    while (d.step?.id !== 'wave2') d.advance();
    cmd({ t: 'sendWave', route: 'R1', unitIds: [E(1)] });
    cmd({ t: 'sendWave', route: 'R2', unitIds: [E(2)] });
    expect(d.step?.id).toBe('wave2');
    cmd({ t: 'sendWave', route: 'R2', unitIds: [E(1), E(2)] });
    expect(d.step?.id).toBe('core');
  });

  it('defence steps wait for round 2 and the tutorial finishes after it', () => {
    const { d, cmd } = mk();
    while (d.step?.id !== 'core') d.advance();
    d.feed({ k: 'roundEnd', round: 1, won: true });
    expect(d.step?.id).toBe('tower');
    expect(d.visible).toBeNull();
    d.setRound(2);
    expect(d.visible?.id).toBe('tower');
    expect(d.waiting).toBe(true);
    d.dismiss();
    cmd({ t: 'place', structureType: 'arrowTower', cell: { x: 1, z: 1 }, rot: 0 });
    cmd({ t: 'place', structureType: 'spikes', cell: { x: 2, z: 2 }, rot: 0 });
    cmd({ t: 'buyGuard', guardType: 'footman', count: 1, spawn: 'core' });
    cmd({ t: 'repair', id: E(3) }, false);
    cmd({ t: 'wheel', option: 'guardsHold' as never });
    d.feed({ k: 'roundEnd', round: 2, won: true });
    expect(d.finished).toBe(true);
  });
});

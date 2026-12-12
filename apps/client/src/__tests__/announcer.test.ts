import type { SimEvent } from '@siege/sim';
import { describe, expect, it } from 'vitest';
import { announceCore, announceEvent, newAnnouncer, type AnnouncerCtx } from '../game/announcer';

const ev = (e: unknown): SimEvent => e as SimEvent;
const types: Record<number, [string, string]> = {
  1: ['map_wall', 'Structure'],
  2: ['map_gate', 'Structure'],
  3: ['knight', 'Hero'],
  4: ['map_inner_wall', 'Structure'],
  5: ['swordsman', 'Unit'],
};
const mk = (side: 'ATT' | 'DEF' = 'DEF', me: 0 | 1 = 0): AnnouncerCtx => ({
  side,
  me,
  typeOf: (id) => types[id]?.[0],
  kindOf: (id) => types[id]?.[1],
  routeName: (r) => `route ${r}`,
});
const keys = (s: ReturnType<typeof newAnnouncer>, evs: SimEvent[], c = mk()) =>
  evs.flatMap((e) => announceEvent(s, e, c)).map((a) => a.key);

describe('announcement reducer (§14.2)', () => {
  it('wave incoming: DEF only, once per wave', () => {
    const s = newAnnouncer();
    const w = (id: number): SimEvent => ev({ t: 'wave_incoming', waveId: id, route: 0 });
    expect(keys(s, [w(1), w(1), w(2)])).toEqual(['wave_incoming', 'wave_incoming']);
    expect(keys(newAnnouncer(), [w(1)], mk('ATT'))).toEqual([]);
  });

  it('outer wall falling vs gate breached, once per structure and round', () => {
    const s = newAnnouncer();
    expect(
      keys(s, [ev({ t: 'breach', id: 1 }), ev({ t: 'breach', id: 1 }), ev({ t: 'breach', id: 2 })]),
    ).toEqual(['wall_falling', 'gate_breached']);
    // Inner walls are not "the wall".
    expect(keys(s, [ev({ t: 'breach', id: 4 })])).toEqual([]);
    // A new round is a new world: the same ids announce again.
    keys(s, [ev({ t: 'phase', phase: 'PREP', round: 2 })]);
    expect(keys(s, [ev({ t: 'breach', id: 1 })])).toEqual(['wall_falling']);
  });

  it('overtime once per round, tunnel detected for DEF only, hero slain once', () => {
    const s = newAnnouncer();
    const ot = ev({ t: 'phase', phase: 'OVERTIME', round: 1 });
    expect(keys(s, [ot, ot])).toEqual(['overtime']);
    expect(keys(s, [{ t: 'tunnel_detected' }])).toEqual(['tunnel_detected']);
    expect(keys(s, [{ t: 'tunnel_detected' }], mk('ATT'))).toEqual([]);
    const die = (id: number): SimEvent =>
      ev({ t: 'death', id, cause: 'melee', killerSide: null, impulse: { x: 0, y: 0, z: 0 } });
    expect(keys(s, [die(3), die(3), die(5)])).toEqual(['hero_slain']);
  });

  it('core below 25 %: once per round from snapshots', () => {
    const s = newAnnouncer();
    expect(announceCore(s, 3000, 6000, 1)).toEqual([]);
    expect(announceCore(s, 1400, 6000, 1).map((a) => a.key)).toEqual(['core_low']);
    expect(announceCore(s, 1000, 6000, 1)).toEqual([]);
    expect(announceCore(s, 0, 6000, 1)).toEqual([]);
    expect(announceCore(s, 1000, 6000, 2).map((a) => a.key)).toEqual(['core_low']);
  });

  it("victory / defeat once per match, from the viewer's player index", () => {
    const end = (winner: 0 | 1 | null): SimEvent => ev({ t: 'match_end', winner, reason: 'score' });
    expect(keys(newAnnouncer(), [end(0), end(0)], mk('DEF', 0))).toEqual(['victory']);
    expect(keys(newAnnouncer(), [end(1)], mk('DEF', 0))).toEqual(['defeat']);
    expect(keys(newAnnouncer(), [end(null)], mk('DEF', 0))).toEqual(['defeat']);
  });

  it('every announcement carries a text and a sound cue', () => {
    const s = newAnnouncer();
    const out = announceEvent(s, ev({ t: 'breach', id: 2 }), mk());
    expect(out[0]).toMatchObject({ text: 'The gate is breached!', cue: 'horn' });
  });
});

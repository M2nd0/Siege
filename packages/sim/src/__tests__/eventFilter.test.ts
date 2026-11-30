import { describe, expect, it } from 'vitest';
import { toEntityId } from '@siege/shared';
import { filterEventsFor } from '../match/eventFilter';
import type { SimEvent } from '../world/events';

const id = toEntityId;
const none = new Set<ReturnType<typeof toEntityId>>();

describe('event filter (TECH_PLAN §8.3)', () => {
  it('delivers entity events only for entities in view now or last tick', () => {
    const ev: SimEvent[] = [
      { t: 'damage', id: id(1), sourceId: 0, amount: 5, x: 0, z: 0 },
      { t: 'damage', id: id(2), sourceId: 0, amount: 5, x: 0, z: 0 },
      { t: 'damage', id: id(3), sourceId: 0, amount: 5, x: 0, z: 0 },
    ];
    const out = filterEventsFor(ev, 0, 'ATT', new Set([id(1)]), new Set([id(2)]));
    expect(out.map((e) => (e as { id: number }).id)).toEqual([1, 2]);
  });

  it('keeps side-specific events to their side', () => {
    const ev: SimEvent[] = [
      { t: 'bounty', side: 'ATT', amount: 10, reason: 'kill' },
      { t: 'bounty', side: 'DEF', amount: 10, reason: 'kill' },
      { t: 'wave_incoming', waveId: 1, route: 'R1' },
      { t: 'wave_sent', waveId: 1, route: 'R1', size: 3 },
      { t: 'hero_mode', player: 0, on: true },
      { t: 'hero_mode', player: 1, on: true },
      { t: 'phase', phase: 'BATTLE', round: 1 },
    ];
    const att = filterEventsFor(ev, 0, 'ATT', none, none).map((e) => e.t);
    expect(att).toEqual(['bounty', 'wave_sent', 'hero_mode', 'phase']);
    const def = filterEventsFor(ev, 1, 'DEF', none, none).map((e) => e.t);
    expect(def).toEqual(['bounty', 'wave_incoming', 'hero_mode', 'phase']);
  });

  it('hides enemy hero abilities out of view', () => {
    const e: SimEvent = {
      t: 'hero_ability',
      heroId: id(9),
      ability: 'sword',
      x: 0,
      y: 0,
      z: 0,
      tx: 0,
      tz: 0,
    };
    expect(filterEventsFor([e], 0, 'ATT', none, none)).toEqual([]);
    expect(filterEventsFor([e], 0, 'ATT', new Set([id(9)]), none)).toEqual([e]);
  });
});

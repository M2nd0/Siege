import { describe, expect, it } from 'vitest';
import { toEntityId } from '@siege/shared';
import { createMatch } from '../match/match';

const impulse = { x: 0, y: 0, z: 0 };

describe('round stats for daily challenges (P11-3)', () => {
  it('counts hero kills, walls, repelled waves, charges and tunnels per player', () => {
    const m = createMatch({ seed: 3, firstAttacker: 0 });
    m.start();
    m.applyCommand(0, { t: 'ready' });
    m.applyCommand(1, { t: 'ready' });
    for (let i = 0; i < 4000 && m.phase !== 'BATTLE'; i++) m.step();
    expect(m.phase).toBe('BATTLE');
    // Player 0 attacks, player 1 defends in round 1.
    m.world.events.push(
      { t: 'hero_spawn', id: toEntityId(900), player: 1, heroClass: 'knight', x: 0, z: 0 },
      { t: 'death', id: toEntityId(900), cause: 'melee', killerSide: 'ATT', impulse },
      {
        t: 'death',
        id: toEntityId(901),
        cause: 'melee',
        killerSide: 'ATT',
        impulse,
        structure: 'map_wall',
      },
      {
        t: 'death',
        id: toEntityId(902),
        cause: 'melee',
        killerSide: 'ATT',
        impulse,
        structure: 'gate',
      },
      { t: 'death', id: toEntityId(903), cause: 'projectile', killerSide: 'DEF', impulse },
      { t: 'wave_repelled', waveId: 1 },
      { t: 'wave_repelled', waveId: 2 },
      { t: 'charge_planted', id: toEntityId(904), heroId: toEntityId(5), x: 0, z: 0, fuse: 10 },
      { t: 'tunnel_open' },
    );
    m.step();
    m.world.coreDestroyed = true;
    m.step();
    expect(m.phase).toBe('ROUND_END');
    const [att, def] = m.rounds[0]!.stats;
    expect(att).toEqual({
      heroKills: 1,
      wallsDestroyed: 1,
      wavesRepelled: 0,
      chargesPlanted: 1,
      tunnelsOpened: 1,
    });
    expect(def).toEqual({
      heroKills: 0,
      wallsDestroyed: 0,
      wavesRepelled: 2,
      chargesPlanted: 0,
      tunnelsOpened: 0,
    });
  });
});

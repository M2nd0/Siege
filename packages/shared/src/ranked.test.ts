import { describe, expect, it } from 'vitest';
import { eloDelta, eloWindow, expectedScore, leagueOf, nicknameError, pickPairs } from './ranked';

describe('elo', () => {
  it('equal ratings: ±16, zero sum', () => {
    expect(eloDelta(1000, 1000, true)).toBe(16);
    expect(eloDelta(1000, 1000, false)).toBe(-16);
    expect(expectedScore(1200, 1000)).toBeCloseTo(0.7597, 3);
  });
  it('upset pays more', () => {
    expect(eloDelta(1000, 1400, true)).toBe(29);
    expect(eloDelta(1400, 1000, true)).toBe(3);
  });
});

describe('leagues', () => {
  it('thresholds per §10.2', () => {
    const l = (e: number) => leagueOf(e);
    expect([l(899), l(900), l(1099), l(1100), l(1300), l(1500), l(1699), l(1700)]).toEqual([
      'iron',
      'bronze',
      'bronze',
      'silver',
      'gold',
      'diamond',
      'diamond',
      'master',
    ]);
  });
});

describe('matchmaking window', () => {
  it('widens by 50 per 5 s up to 400', () => {
    expect([0, 4.9, 5, 10, 30, 100].map(eloWindow)).toEqual([100, 100, 150, 200, 400, 400]);
  });
  it('pairs only when both windows allow it', () => {
    const q = [
      { id: 'a', elo: 1000, joinedAt: 0 },
      { id: 'b', elo: 1250, joinedAt: 0 },
    ];
    expect(pickPairs(q, 0)).toHaveLength(0);
    expect(pickPairs(q, 25_000)).toHaveLength(1); // window 350 ≥ 250
  });
  it("a newcomer's small window blocks an old player's wide one", () => {
    const q = [
      { id: 'old', elo: 1000, joinedAt: 0 },
      { id: 'new', elo: 1300, joinedAt: 29_000 },
    ];
    expect(pickPairs(q, 30_000)).toHaveLength(0);
    expect(pickPairs(q, 29_000 + 20_000)).toHaveLength(1);
  });
  it('picks the closest rating and uses each player once', () => {
    const q = [
      { id: 'a', elo: 1000, joinedAt: 0 },
      { id: 'b', elo: 1080, joinedAt: 1 },
      { id: 'c', elo: 1020, joinedAt: 2 },
    ];
    const p = pickPairs(q, 1000);
    expect(p).toHaveLength(1);
    expect(p[0]!.map((e) => e.id)).toEqual(['a', 'c']);
  });
});

describe('nickname', () => {
  it('rules', () => {
    expect(nicknameError('ab')).toMatch(/3–16/);
    expect(nicknameError('a'.repeat(17))).toMatch(/3–16/);
    expect(nicknameError('bad name')).toMatch(/letters/);
    expect(nicknameError('Good_Name1')).toBeNull();
  });
});

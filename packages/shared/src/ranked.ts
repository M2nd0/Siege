/** Elo, leagues, matchmaking windows and nickname rules (TECH_PLAN §9.4, §10). Pure functions. */
import { RANKED } from './balance/ranked';

export function expectedScore(own: number, opp: number): number {
  return 1 / (1 + 10 ** ((opp - own) / 400));
}

/** Elo change of `own` against `opp`; `won` = true for the winner. Mirrors `record_match` (SQL). */
export function eloDelta(own: number, opp: number, won: boolean): number {
  return Math.round(RANKED.eloK * ((won ? 1 : 0) - expectedScore(own, opp)));
}

export type League = 'iron' | 'bronze' | 'silver' | 'gold' | 'diamond' | 'master';

export function leagueOf(elo: number): League {
  let name: League = 'iron';
  for (const l of RANKED.leagues) if (elo >= l.min) name = l.name;
  return name;
}

/** Elo window of a player that has waited `waitSeconds` (§9.4). */
export function eloWindow(waitSeconds: number): number {
  return Math.min(
    RANKED.windowBase + RANKED.windowStep * Math.floor(waitSeconds / RANKED.windowStepSeconds),
    RANKED.windowMax,
  );
}

export interface QueueEntry {
  id: string;
  elo: number;
  joinedAt: number;
}

/** Pairs waiting players (oldest first); both windows must allow the pairing. `now` in ms. */
export function pickPairs(queue: readonly QueueEntry[], now: number): [QueueEntry, QueueEntry][] {
  const waiting = [...queue].sort((a, b) => a.joinedAt - b.joinedAt);
  const used = new Set<string>();
  const pairs: [QueueEntry, QueueEntry][] = [];
  for (const a of waiting) {
    if (used.has(a.id)) continue;
    const wa = eloWindow((now - a.joinedAt) / 1000);
    let best: QueueEntry | null = null;
    for (const b of waiting) {
      if (b === a || used.has(b.id)) continue;
      const diff = Math.abs(a.elo - b.elo);
      if (diff > wa || diff > eloWindow((now - b.joinedAt) / 1000)) continue;
      if (!best || diff < Math.abs(a.elo - best.elo)) best = b;
    }
    if (best) {
      used.add(a.id);
      used.add(best.id);
      pairs.push([a, best]);
    }
  }
  return pairs;
}

/** Null = valid. Same rules as the database check constraint. */
export function nicknameError(nick: string): string | null {
  if (nick.length < RANKED.nickname.min || nick.length > RANKED.nickname.max)
    return `Nickname must be ${RANKED.nickname.min}–${RANKED.nickname.max} characters`;
  if (!new RegExp(RANKED.nickname.pattern).test(nick))
    return 'Only letters, digits and underscore are allowed';
  return null;
}

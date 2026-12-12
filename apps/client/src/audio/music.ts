/** Music state machine (TECH_PLAN §14.2): prep → battle → overtime loops, stingers at the end. */
import type { Phase, PlayerIdx } from '@siege/shared';

export type LoopId = 'prep' | 'battle' | 'overtime';
export type StingerId = 'victory' | 'defeat';

export interface MusicState {
  loop: LoopId | null;
  stinger: StingerId | null;
}

export type MusicInput =
  | { t: 'phase'; phase: Phase }
  | { t: 'round_end'; winner: PlayerIdx; me: PlayerIdx }
  | { t: 'match_end'; winner: PlayerIdx | null; me: PlayerIdx }
  | { t: 'stop' };

export type MusicAction =
  { type: 'loop'; id: LoopId } | { type: 'stinger'; id: StingerId } | { type: 'stop' };

export const MUSIC_START: MusicState = { loop: null, stinger: null };

export const loopForPhase = (p: Phase): LoopId | null =>
  p === 'PREP' || p === 'COUNTDOWN' || p === 'LOBBY'
    ? 'prep'
    : p === 'BATTLE'
      ? 'battle'
      : p === 'OVERTIME'
        ? 'overtime'
        : null;

/** Next state and the action the audio manager must take (null: nothing changes). */
export function musicReduce(
  s: MusicState,
  input: MusicInput,
): { state: MusicState; action: MusicAction | null } {
  switch (input.t) {
    case 'phase': {
      const id = loopForPhase(input.phase);
      if (!id || (s.loop === id && !s.stinger)) return { state: s, action: null };
      return { state: { loop: id, stinger: null }, action: { type: 'loop', id } };
    }
    case 'round_end':
    case 'match_end': {
      const win = input.winner === input.me;
      const id: StingerId = input.winner === null ? 'defeat' : win ? 'victory' : 'defeat';
      // The same stinger is never restarted (a match end follows its last round end).
      if (s.stinger === id) return { state: s, action: null };
      return { state: { loop: s.loop, stinger: id }, action: { type: 'stinger', id } };
    }
    default:
      return { state: MUSIC_START, action: { type: 'stop' } };
  }
}

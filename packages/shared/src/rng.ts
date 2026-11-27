/**
 * Seeded pseudo-random number generator (mulberry32).
 * The simulation must use this instead of Math.random() (TECH_PLAN §4, determinism).
 */
export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform integer in [min, max] (inclusive). */
  int(min: number, max: number): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Picks a random element of a non-empty array. */
  pick<T>(items: readonly T[]): T;
  /** Current internal state; restoring it with `setState` reproduces the sequence. */
  getState(): number;
  setState(state: number): void;
}

/** One mulberry32 step: returns [nextState, value in [0,1)]. */
export function mulberry32Step(state: number): [number, number] {
  const s = (state + 0x6d2b79f5) | 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return [s, value];
}

export function createRng(seed: number): Rng {
  let state = seed | 0;
  const next = (): number => {
    const [s, v] = mulberry32Step(state);
    state = s;
    return v;
  };
  return {
    next,
    int(min, max) {
      if (max < min) throw new RangeError(`int(): max (${max}) < min (${min})`);
      return min + Math.floor(next() * (max - min + 1));
    },
    range(min, max) {
      return min + next() * (max - min);
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) throw new RangeError('pick(): empty array');
      return items[Math.floor(next() * items.length)] as T;
    },
    getState: () => state,
    setState(s) {
      state = s | 0;
    },
  };
}

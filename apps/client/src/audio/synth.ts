/**
 * Code-generated sounds (TECH_PLAN §14.2, P14). Every cue has a recipe here, so the game is
 * never silent: CC0 sample files (`public/audio`, see docs/CREDITS.md) replace a recipe only
 * when they load. Pure functions on `Float32Array`, no Web Audio: they run in Node tests.
 */
import { AUDIO, MUSIC } from '@siege/shared';

export type Wave = 'sine' | 'tri' | 'saw' | 'square';

/** Deterministic noise source (LCG), so generated sounds are identical on every run. */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296 - 0.5;
  };
}

export const newBuf = (sec: number, sr: number): Float32Array =>
  new Float32Array(Math.max(1, Math.round(sec * sr)));

function osc(wave: Wave, phase: number): number {
  const p = phase - Math.floor(phase);
  switch (wave) {
    case 'sine':
      return Math.sin(p * Math.PI * 2);
    case 'tri':
      return 4 * Math.abs(p - 0.5) - 1;
    case 'saw':
      return 2 * p - 1;
    default:
      return p < 0.5 ? 1 : -1;
  }
}

export interface ToneOpts {
  wave?: Wave;
  /** Frequency at the end (Hz); the sweep is exponential. */
  to?: number;
  /** Exponential decay rate (1/s). */
  decay?: number;
  attack?: number;
  gain?: number;
  /** Start offset (s). */
  at?: number;
  /** Duration of the note (s); defaults to the rest of the buffer. */
  dur?: number;
  /** Vibrato depth (fraction of frequency) at 5.5 Hz. */
  vib?: number;
  /** Wrap the tail around the buffer end (seamless loops). */
  wrap?: boolean;
}

/** Adds a (swept) tone into `out`. */
export function addTone(out: Float32Array, sr: number, freq: number, o: ToneOpts = {}): void {
  const { wave = 'sine', decay = 6, attack = 0.005, gain = 0.5, at = 0, vib = 0 } = o;
  const start = Math.round(at * sr);
  const dur = o.dur ?? (out.length - start) / sr;
  const n = Math.min(Math.round(dur * sr), o.wrap ? out.length : out.length - start);
  const to = o.to ?? freq;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const k = n > 1 ? i / (n - 1) : 0;
    let f = freq * Math.pow(to / freq, k);
    if (vib) f *= 1 + vib * Math.sin(t * 2 * Math.PI * 5.5);
    phase += f / sr;
    const a = attack > 0 ? Math.min(1, t / attack) : 1;
    // Short release so notes never click.
    const r = Math.min(1, (dur - t) / 0.01);
    const v = osc(wave, phase) * Math.exp(-decay * t) * a * Math.max(0, r) * gain;
    const idx = start + i;
    const k2 = o.wrap ? idx % out.length : idx;
    out[k2] = (out[k2] ?? 0) + v;
  }
}

export interface NoiseOpts {
  /** One-pole low-pass cut-off (Hz), 0 = none. */
  lp?: number;
  /** One-pole high-pass cut-off (Hz), 0 = none. */
  hp?: number;
  decay?: number;
  attack?: number;
  gain?: number;
  at?: number;
  dur?: number;
  seed?: number;
  /** Cut-off sweep: low-pass moves to this frequency over the duration. */
  lpTo?: number;
  wrap?: boolean;
}

/** Adds filtered noise into `out`. */
export function addNoise(out: Float32Array, sr: number, o: NoiseOpts = {}): void {
  const { lp = 0, hp = 0, decay = 8, attack = 0.002, gain = 0.5, at = 0, seed = 7 } = o;
  const rnd = makeRng(seed);
  const start = Math.round(at * sr);
  const dur = o.dur ?? (out.length - start) / sr;
  const n = Math.min(Math.round(dur * sr), o.wrap ? out.length : out.length - start);
  let yl = 0;
  let yh = 0;
  const coef = (fc: number): number => 1 - Math.exp((-2 * Math.PI * fc) / sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let x = rnd() * 2;
    if (lp) {
      const fc = o.lpTo ? lp * Math.pow(o.lpTo / lp, i / n) : lp;
      yl += coef(fc) * (x - yl);
      x = yl;
    }
    if (hp) {
      yh += coef(hp) * (x - yh);
      x -= yh;
    }
    const a = attack > 0 ? Math.min(1, t / attack) : 1;
    const r = Math.min(1, (dur - t) / 0.01);
    const idx = start + i;
    const k2 = o.wrap ? idx % out.length : idx;
    out[k2] = (out[k2] ?? 0) + x * Math.exp(-decay * t) * a * Math.max(0, r) * gain;
  }
}

/** Soft-clips and normalises the peak to `peak`. */
export function finish(out: Float32Array, peak = 0.9): Float32Array {
  let m = 0;
  for (let i = 0; i < out.length; i++) m = Math.max(m, Math.abs(out[i]!));
  const k = m > 0 ? peak / m : 1;
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i]! * k * 1.2) / Math.tanh(1.2);
  return out;
}

// ------------------------------------------------------------------ cue recipes

type Recipe = (sr: number) => Float32Array;

const recipe = (sec: number, fn: (b: Float32Array, sr: number) => void, peak = 0.9): Recipe => {
  return (sr) => {
    const b = newBuf(sec, sr);
    fn(b, sr);
    return finish(b, peak);
  };
};

/** Recipes by cue id (`cues.ts`). */
export const RECIPES: Record<string, Recipe> = {
  swing: recipe(0.35, (b, sr) => {
    addNoise(b, sr, { lp: 900, lpTo: 4200, hp: 300, decay: 9, attack: 0.08, gain: 0.8, seed: 3 });
  }),
  sword_hit: recipe(0.45, (b, sr) => {
    addNoise(b, sr, { hp: 1500, decay: 40, gain: 0.7, seed: 11 });
    addTone(b, sr, 1900, { decay: 18, gain: 0.25 });
    addTone(b, sr, 2870, { decay: 22, gain: 0.15 });
    addTone(b, sr, 180, { to: 90, decay: 30, gain: 0.5 });
  }),
  shield_block: recipe(0.5, (b, sr) => {
    addNoise(b, sr, { lp: 5000, hp: 400, decay: 35, gain: 0.5, seed: 5 });
    addTone(b, sr, 520, { decay: 12, gain: 0.35, wave: 'tri' });
    addTone(b, sr, 1180, { decay: 16, gain: 0.2 });
  }),
  arrow_release: recipe(0.3, (b, sr) => {
    addNoise(b, sr, { lp: 600, decay: 60, gain: 0.6, seed: 2 });
    addTone(b, sr, 190, { to: 110, decay: 30, gain: 0.5, wave: 'tri' });
    addNoise(b, sr, { hp: 3000, lp: 7000, decay: 12, attack: 0.04, at: 0.03, gain: 0.25, seed: 9 });
  }),
  arrow_impact: recipe(0.25, (b, sr) => {
    addNoise(b, sr, { lp: 1800, decay: 55, gain: 0.7, seed: 21 });
    addTone(b, sr, 260, { to: 120, decay: 45, gain: 0.5 });
  }),
  bolt_release: recipe(0.45, (b, sr) => {
    addNoise(b, sr, { lp: 500, decay: 35, gain: 0.7, seed: 4 });
    addTone(b, sr, 130, { to: 55, decay: 14, gain: 0.7, wave: 'tri' });
    addNoise(b, sr, { hp: 2500, decay: 10, attack: 0.03, at: 0.04, gain: 0.3, seed: 12 });
  }),
  catapult_launch: recipe(0.9, (b, sr) => {
    addTone(b, sr, 95, { to: 38, decay: 6, gain: 0.8, wave: 'tri' });
    addNoise(b, sr, { lp: 500, decay: 12, gain: 0.7, seed: 31 });
    addNoise(b, sr, {
      lp: 2500,
      lpTo: 400,
      hp: 200,
      decay: 5,
      attack: 0.1,
      at: 0.08,
      gain: 0.5,
      seed: 32,
    });
  }),
  stone_impact: recipe(0.9, (b, sr) => {
    addTone(b, sr, 80, { to: 32, decay: 9, gain: 0.9 });
    addNoise(b, sr, { lp: 1400, decay: 11, gain: 0.8, seed: 41 });
    addNoise(b, sr, { lp: 3000, hp: 600, decay: 7, at: 0.05, gain: 0.35, seed: 42 });
  }),
  ram_thud: recipe(0.8, (b, sr) => {
    addTone(b, sr, 62, { to: 26, decay: 7, gain: 1 });
    addNoise(b, sr, { lp: 500, decay: 14, gain: 0.7, seed: 51 });
    addTone(b, sr, 140, { to: 70, decay: 18, gain: 0.35, wave: 'tri' });
  }),
  wall_hit: recipe(0.4, (b, sr) => {
    addNoise(b, sr, { lp: 1600, decay: 28, gain: 0.7, seed: 61 });
    addTone(b, sr, 110, { to: 55, decay: 20, gain: 0.7 });
  }),
  wall_crumble: recipe(1.1, (b, sr) => {
    for (let i = 0; i < 9; i++)
      addNoise(b, sr, {
        lp: 1100 + i * 260,
        hp: 150,
        decay: 14,
        at: i * 0.07 + (i % 3) * 0.02,
        gain: 0.4,
        seed: 70 + i,
      });
    addTone(b, sr, 70, { to: 40, decay: 4, gain: 0.5 });
  }),
  wall_collapse: recipe(2.2, (b, sr) => {
    addTone(b, sr, 52, { to: 24, decay: 2.2, gain: 1 });
    addNoise(b, sr, { lp: 700, decay: 2.2, gain: 0.8, seed: 81 });
    for (let i = 0; i < 16; i++)
      addNoise(b, sr, {
        lp: 900 + (i % 5) * 400,
        hp: 120,
        decay: 10,
        at: 0.12 + i * 0.09,
        gain: 0.3,
        seed: 82 + i,
      });
  }),
  gate_breach: recipe(1.6, (b, sr) => {
    addTone(b, sr, 70, { to: 30, decay: 3, gain: 1 });
    addNoise(b, sr, { lp: 900, decay: 3, gain: 0.8, seed: 91 });
    addNoise(b, sr, { hp: 800, lp: 4000, decay: 6, at: 0.05, gain: 0.5, seed: 92 });
    addTone(b, sr, 240, { to: 180, decay: 5, at: 0.1, gain: 0.3, wave: 'saw', vib: 0.02 });
  }),
  wood_creak: recipe(0.8, (b, sr) => {
    addTone(b, sr, 140, { to: 260, decay: 3, attack: 0.1, gain: 0.35, wave: 'saw', vib: 0.06 });
    addNoise(b, sr, { lp: 1200, hp: 200, decay: 4, attack: 0.15, gain: 0.25, seed: 101 });
  }),
  tower_dock: recipe(0.9, (b, sr) => {
    addTone(b, sr, 75, { to: 35, decay: 7, gain: 0.9 });
    addNoise(b, sr, { lp: 800, decay: 10, gain: 0.6, seed: 111 });
    addTone(b, sr, 180, {
      to: 140,
      decay: 4,
      at: 0.1,
      attack: 0.1,
      gain: 0.25,
      wave: 'saw',
      vib: 0.05,
    });
  }),
  trap_spikes: recipe(0.4, (b, sr) => {
    addNoise(b, sr, { hp: 1800, decay: 40, gain: 0.7, seed: 121 });
    addTone(b, sr, 700, { to: 300, decay: 25, gain: 0.3, wave: 'saw' });
  }),
  trap_oil: recipe(1.3, (b, sr) => {
    addNoise(b, sr, { lp: 2500, hp: 300, decay: 2.5, attack: 0.05, gain: 0.5, seed: 131 });
    addTone(b, sr, 90, { to: 60, decay: 4, gain: 0.5, wave: 'tri' });
    for (let i = 0; i < 10; i++)
      addTone(b, sr, 900 + ((i * 137) % 800), { decay: 40, at: 0.2 + i * 0.1, gain: 0.12 });
  }),
  trap_ice: recipe(0.9, (b, sr) => {
    addTone(b, sr, 2400, { to: 3600, decay: 7, gain: 0.3 });
    addTone(b, sr, 3150, { to: 4200, decay: 9, gain: 0.2, at: 0.04 });
    addNoise(b, sr, { hp: 3500, decay: 8, gain: 0.35, seed: 141 });
  }),
  trapdoor: recipe(0.8, (b, sr) => {
    addNoise(b, sr, { lp: 700, decay: 8, gain: 0.7, seed: 151 });
    addTone(b, sr, 110, { to: 45, decay: 6, gain: 0.8 });
    addTone(b, sr, 300, { to: 150, decay: 7, at: 0.15, gain: 0.25, wave: 'saw' });
  }),
  spell_fire: recipe(1.4, (b, sr) => {
    addNoise(b, sr, { lp: 1800, lpTo: 600, decay: 2.2, attack: 0.15, gain: 0.7, seed: 161 });
    addTone(b, sr, 160, { to: 80, decay: 2.5, attack: 0.1, gain: 0.5, wave: 'saw', vib: 0.03 });
  }),
  spell_ice: recipe(1.1, (b, sr) => {
    addTone(b, sr, 1200, { to: 2800, decay: 3, attack: 0.05, gain: 0.3, wave: 'tri' });
    addTone(b, sr, 1800, { to: 3600, decay: 4, at: 0.08, gain: 0.2 });
    addNoise(b, sr, { hp: 3000, decay: 5, gain: 0.25, seed: 171 });
  }),
  spell_meteor: recipe(2.2, (b, sr) => {
    addNoise(b, sr, { lp: 3000, lpTo: 300, decay: 1.4, attack: 0.5, gain: 0.7, seed: 181 });
    addTone(b, sr, 900, { to: 70, decay: 1.6, attack: 0.3, gain: 0.35, wave: 'saw' });
    addTone(b, sr, 55, { to: 28, decay: 3, at: 1.2, gain: 0.9 });
    addNoise(b, sr, { lp: 1000, decay: 3, at: 1.2, gain: 0.8, seed: 182 });
  }),
  spell_cast: recipe(0.9, (b, sr) => {
    addTone(b, sr, 440, { to: 880, decay: 4, attack: 0.04, gain: 0.35, wave: 'tri', vib: 0.02 });
    addTone(b, sr, 660, { to: 1320, decay: 5, at: 0.05, gain: 0.2 });
    addNoise(b, sr, { hp: 2500, decay: 6, gain: 0.2, seed: 191 });
  }),
  war_cry: recipe(1.1, (b, sr) => {
    addTone(b, sr, 150, { to: 120, decay: 2.5, attack: 0.08, gain: 0.5, wave: 'saw', vib: 0.05 });
    addTone(b, sr, 225, {
      to: 180,
      decay: 2.5,
      attack: 0.08,
      gain: 0.3,
      wave: 'square',
      vib: 0.05,
    });
    addNoise(b, sr, { lp: 1500, hp: 200, decay: 2.5, attack: 0.1, gain: 0.3, seed: 201 });
  }),
  explosion: recipe(1.6, (b, sr) => {
    addTone(b, sr, 80, { to: 28, decay: 3.2, gain: 1 });
    addNoise(b, sr, { lp: 2200, lpTo: 300, decay: 3, gain: 0.9, seed: 211 });
    addNoise(b, sr, { hp: 1500, decay: 12, gain: 0.4, seed: 212 });
  }),
  troll_roar: recipe(1.5, (b, sr) => {
    addTone(b, sr, 85, { to: 55, decay: 1.6, attack: 0.15, gain: 0.7, wave: 'saw', vib: 0.08 });
    addTone(b, sr, 127, {
      to: 90,
      decay: 1.8,
      attack: 0.15,
      gain: 0.35,
      wave: 'square',
      vib: 0.08,
    });
    addNoise(b, sr, { lp: 900, decay: 1.8, attack: 0.1, gain: 0.35, seed: 221 });
  }),
  bark_charge: recipe(0.7, (b, sr) => {
    addTone(b, sr, 190, { to: 150, decay: 3.5, attack: 0.05, gain: 0.5, wave: 'saw', vib: 0.05 });
    addTone(b, sr, 285, {
      to: 220,
      decay: 3.5,
      attack: 0.05,
      at: 0.12,
      gain: 0.35,
      wave: 'saw',
      vib: 0.05,
    });
    addNoise(b, sr, { lp: 2000, hp: 300, decay: 4, gain: 0.25, seed: 231 });
  }),
  death_unit: recipe(0.7, (b, sr) => {
    addTone(b, sr, 240, { to: 90, decay: 4.5, attack: 0.02, gain: 0.5, wave: 'saw', vib: 0.06 });
    addNoise(b, sr, { lp: 1200, decay: 7, gain: 0.35, seed: 241 });
  }),
  death_hero: recipe(1.3, (b, sr) => {
    addTone(b, sr, 220, { to: 70, decay: 2.2, attack: 0.02, gain: 0.5, wave: 'saw', vib: 0.05 });
    addTone(b, sr, 110, { to: 40, decay: 3, gain: 0.7 });
    addNoise(b, sr, { lp: 1500, decay: 5, gain: 0.4, seed: 251 });
  }),
  horn: recipe(1.9, (b, sr) => {
    // Announcement cue: a two-note war horn.
    addTone(b, sr, 196, { decay: 1.4, attack: 0.12, gain: 0.55, wave: 'saw', vib: 0.01, dur: 0.8 });
    addTone(b, sr, 98, { decay: 1.4, attack: 0.12, gain: 0.5, wave: 'tri', dur: 0.8 });
    addTone(b, sr, 262, {
      decay: 1.1,
      attack: 0.1,
      at: 0.7,
      gain: 0.55,
      wave: 'saw',
      vib: 0.01,
      dur: 1.1,
    });
    addTone(b, sr, 131, { decay: 1.1, attack: 0.1, at: 0.7, gain: 0.5, wave: 'tri', dur: 1.1 });
  }),
  alarm: recipe(1.2, (b, sr) => {
    for (let i = 0; i < 3; i++) {
      addTone(b, sr, 330, {
        decay: 5,
        attack: 0.01,
        at: i * 0.4,
        dur: 0.3,
        gain: 0.5,
        wave: 'square',
      });
      addTone(b, sr, 247, {
        decay: 5,
        attack: 0.01,
        at: i * 0.4 + 0.15,
        dur: 0.2,
        gain: 0.35,
        wave: 'square',
      });
    }
  }),
  tunnel_rumble: recipe(1.8, (b, sr) => {
    addNoise(b, sr, { lp: 180, decay: 1.2, attack: 0.3, gain: 1, seed: 261 });
    addTone(b, sr, 38, { decay: 1.2, attack: 0.3, gain: 0.8, vib: 0.04 });
  }),
  build_done: recipe(0.5, (b, sr) => {
    addNoise(b, sr, { hp: 900, decay: 40, gain: 0.5, seed: 271 });
    addTone(b, sr, 330, { to: 250, decay: 25, gain: 0.5, wave: 'tri' });
    addNoise(b, sr, { hp: 900, decay: 40, at: 0.14, gain: 0.4, seed: 272 });
  }),
  hero_spawn: recipe(1.0, (b, sr) => {
    addTone(b, sr, 330, { to: 660, decay: 3, attack: 0.05, gain: 0.35, wave: 'tri' });
    addTone(b, sr, 495, { to: 990, decay: 3, at: 0.1, gain: 0.25, wave: 'sine' });
    addNoise(b, sr, { hp: 3000, decay: 6, gain: 0.2, seed: 281 });
  }),
  charge_plant: recipe(0.3, (b, sr) => {
    addNoise(b, sr, { hp: 1000, decay: 50, gain: 0.5, seed: 291 });
    addTone(b, sr, 880, { decay: 40, gain: 0.3 });
  }),
  knock: recipe(0.3, (b, sr) => {
    addNoise(b, sr, { lp: 900, decay: 40, gain: 0.6, seed: 301 });
    addTone(b, sr, 100, { to: 60, decay: 30, gain: 0.6 });
  }),
  coin: recipe(0.35, (b, sr) => {
    addTone(b, sr, 1320, { decay: 22, gain: 0.35 });
    addTone(b, sr, 1760, { decay: 18, at: 0.06, gain: 0.3 });
  }),
  ui_click: recipe(0.12, (b, sr) => {
    addTone(b, sr, 900, { to: 600, decay: 60, attack: 0.001, gain: 0.5, wave: 'tri' });
    addNoise(b, sr, { hp: 2000, decay: 120, gain: 0.15, seed: 311 });
  }),
  ui_confirm: recipe(0.3, (b, sr) => {
    addTone(b, sr, 523, { decay: 12, gain: 0.4, wave: 'tri', dur: 0.12 });
    addTone(b, sr, 784, { decay: 10, at: 0.08, gain: 0.4, wave: 'tri' });
  }),
  ui_error: recipe(0.3, (b, sr) => {
    addTone(b, sr, 180, { decay: 9, gain: 0.5, wave: 'square', dur: 0.12 });
    addTone(b, sr, 140, { decay: 9, at: 0.1, gain: 0.5, wave: 'square' });
  }),
  unit_ack: recipe(0.16, (b, sr) => {
    addTone(b, sr, 330, { to: 440, decay: 30, attack: 0.002, gain: 0.4, wave: 'tri' });
    addNoise(b, sr, { lp: 1400, decay: 60, gain: 0.12, seed: 313 });
  }),
  ui_back: recipe(0.2, (b, sr) => {
    addTone(b, sr, 600, { to: 420, decay: 30, gain: 0.4, wave: 'tri' });
  }),
};

// ------------------------------------------------------------------ music

/** Note frequency from a MIDI number. */
export const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

export type TrackId = 'prep' | 'battle' | 'overtime' | 'victory' | 'defeat';

interface LoopSpec {
  bpm: number;
  bars: number;
}

/** Chord roots (MIDI) per bar for the minor-key loops (i – VI – III – VII …). */
const PROG = [50, 46, 53, 48, 50, 46, 55, 48];

function renderLoop(id: 'prep' | 'battle' | 'overtime', spec: LoopSpec, sr: number): Float32Array {
  const beat = 60 / spec.bpm;
  const bar = beat * 4;
  const b = newBuf(bar * spec.bars, sr);
  for (let k = 0; k < spec.bars; k++) {
    const root = PROG[k % PROG.length]!;
    const t0 = k * bar;
    const third = root + 3;
    const fifth = root + 7;
    if (id === 'prep') {
      // Slow pad, soft pulse, sparse plucked melody.
      for (const n of [root - 12, root, third, fifth])
        addTone(b, sr, midi(n), {
          wave: 'tri',
          attack: 0.6,
          decay: 0.5,
          gain: 0.12,
          at: t0,
          dur: bar * 1.05,
          vib: 0.004,
          wrap: true,
        });
      for (let i = 0; i < 4; i++)
        addTone(b, sr, midi(root - 12), {
          decay: 5,
          gain: 0.25,
          at: t0 + i * beat,
          dur: beat * 0.9,
          wrap: true,
        });
      const mel = [fifth + 12, third + 12, root + 12, fifth + 7];
      for (let i = 0; i < 4; i++)
        if ((k + i) % 2 === 0)
          addTone(b, sr, midi(mel[(i + k) % 4]!), {
            wave: 'tri',
            decay: 3,
            gain: 0.14,
            at: t0 + i * beat,
            dur: beat * 1.8,
            wrap: true,
          });
    } else if (id === 'battle') {
      // Driving drums, bass ostinato, string-like power chord.
      for (let i = 0; i < 8; i++) {
        const t = t0 + i * beat * 0.5;
        addTone(b, sr, midi(root - 24), {
          wave: 'saw',
          decay: 7,
          gain: 0.2,
          at: t,
          dur: beat * 0.45,
          wrap: true,
        });
      }
      for (let i = 0; i < 4; i++) {
        addTone(b, sr, 90, {
          to: 42,
          decay: 14,
          gain: 0.7,
          at: t0 + i * beat,
          dur: 0.25,
          wrap: true,
        });
        if (i % 2 === 1)
          addNoise(b, sr, {
            lp: 3500,
            hp: 500,
            decay: 22,
            gain: 0.3,
            at: t0 + i * beat,
            dur: 0.2,
            seed: 400 + k * 4 + i,
            wrap: true,
          });
        addNoise(b, sr, {
          hp: 6000,
          decay: 60,
          gain: 0.1,
          at: t0 + i * beat + beat * 0.5,
          dur: 0.06,
          seed: 450 + k * 4 + i,
          wrap: true,
        });
      }
      for (const n of [root, fifth, root + 12])
        addTone(b, sr, midi(n), {
          wave: 'saw',
          attack: 0.08,
          decay: 0.8,
          gain: 0.07,
          at: t0,
          dur: bar,
          vib: 0.006,
          wrap: true,
        });
      const mel = [root + 12, third + 12, fifth + 12, third + 12];
      for (let i = 0; i < 4; i++)
        if (i % 2 === 0 || k % 2)
          addTone(b, sr, midi(mel[i]!), {
            wave: 'square',
            decay: 6,
            gain: 0.06,
            at: t0 + i * beat,
            dur: beat * 0.7,
            wrap: true,
          });
    } else {
      // Overtime: faster, tenser: tremolo strings, double-time drums, alarm-like stabs.
      for (let i = 0; i < 16; i++) {
        const t = t0 + i * beat * 0.25;
        addTone(b, sr, midi(root - 24), {
          wave: 'saw',
          decay: 9,
          gain: 0.14,
          at: t,
          dur: beat * 0.2,
          wrap: true,
        });
      }
      for (let i = 0; i < 8; i++) {
        addTone(b, sr, 95, {
          to: 42,
          decay: 16,
          gain: 0.6,
          at: t0 + i * beat * 0.5,
          dur: 0.2,
          wrap: true,
        });
        if (i % 2 === 1)
          addNoise(b, sr, {
            lp: 4000,
            hp: 600,
            decay: 24,
            gain: 0.3,
            at: t0 + i * beat * 0.5,
            dur: 0.15,
            seed: 500 + k * 8 + i,
            wrap: true,
          });
      }
      for (const n of [root + 12, third + 12, fifth + 12])
        for (let i = 0; i < 8; i++)
          addTone(b, sr, midi(n), {
            wave: 'saw',
            attack: 0.005,
            decay: 7,
            gain: 0.04,
            at: t0 + i * beat * 0.5,
            dur: beat * 0.45,
            vib: 0.01,
            wrap: true,
          });
      addTone(b, sr, midi(root + 24 + (k % 2 ? 1 : 0)), {
        wave: 'square',
        decay: 3,
        gain: 0.05,
        at: t0 + beat * 2,
        dur: beat * 1.5,
        wrap: true,
      });
    }
  }
  return finish(b, 0.8);
}

function renderStinger(win: boolean, sec: number, sr: number): Float32Array {
  const b = newBuf(sec, sr);
  if (win) {
    // Rising major fanfare with a held chord.
    const notes = [60, 64, 67, 72];
    notes.forEach((n, i) => {
      addTone(b, sr, midi(n), {
        wave: 'saw',
        attack: 0.02,
        decay: 1.5,
        gain: 0.2,
        at: i * 0.22,
        dur: 1.2,
      });
      addTone(b, sr, midi(n - 12), {
        wave: 'tri',
        attack: 0.02,
        decay: 1.5,
        gain: 0.2,
        at: i * 0.22,
        dur: 1.2,
      });
    });
    for (const n of [60, 64, 67, 72, 76])
      addTone(b, sr, midi(n), {
        wave: 'saw',
        attack: 0.05,
        decay: 0.7,
        gain: 0.14,
        at: 1.0,
        vib: 0.005,
      });
    addTone(b, sr, midi(36), { decay: 1.0, gain: 0.5, at: 1.0 });
    addNoise(b, sr, { hp: 5000, decay: 4, gain: 0.1, at: 1.0, seed: 601 });
  } else {
    // Falling minor line and a low toll.
    const notes = [67, 63, 60, 55];
    notes.forEach((n, i) =>
      addTone(b, sr, midi(n), {
        wave: 'saw',
        attack: 0.03,
        decay: 1.4,
        gain: 0.2,
        at: i * 0.4,
        dur: 1.4,
      }),
    );
    for (const n of [43, 50, 55, 58])
      addTone(b, sr, midi(n), {
        wave: 'tri',
        attack: 0.1,
        decay: 0.7,
        gain: 0.18,
        at: 1.6,
        vib: 0.005,
      });
    addTone(b, sr, midi(31), { decay: 0.8, gain: 0.7, at: 1.6 });
  }
  return finish(b, 0.85);
}

/** Music loop or stinger as samples. */
export function renderTrack(id: TrackId, sr: number = AUDIO.synthRate): Float32Array {
  switch (id) {
    case 'prep':
      return renderLoop('prep', MUSIC.prep, sr);
    case 'battle':
      return renderLoop('battle', MUSIC.battle, sr);
    case 'overtime':
      return renderLoop('overtime', MUSIC.overtime, sr);
    case 'victory':
      return renderStinger(true, MUSIC.victory.sec, sr);
    default:
      return renderStinger(false, MUSIC.defeat.sec, sr);
  }
}

/** Renders a cue from its recipe. */
export function renderCue(id: string, sr: number = AUDIO.synthRate): Float32Array {
  const r = RECIPES[id];
  if (!r) throw new Error(`no recipe for cue ${id}`);
  return r(sr);
}

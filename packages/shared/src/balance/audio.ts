/**
 * Audio numbers (TECH_PLAN §14.2, P14). Presentation only; CLAUDE.md keeps every tunable
 * number under `balance/`.
 */
export const AUDIO_CHANNELS = ['master', 'music', 'sfx', 'voice', 'ui'] as const;
export type AudioChannel = (typeof AUDIO_CHANNELS)[number];

export const AUDIO = {
  /** Simultaneous voices; the farthest, lowest-priority one is dropped or stolen (§14.2). */
  maxVoices: 32,
  /** Music crossfade between prep, battle and overtime loops (§14.2). */
  crossfadeSec: 1.5,
  /** Default mixer volumes, 0..1. */
  defaultVolumes: { master: 0.8, music: 0.45, sfx: 0.9, voice: 0.9, ui: 0.8 } as Record<
    AudioChannel,
    number
  >,
  /** Distance model: full volume inside `refDistance`, then 1 / (1 + rolloff · excess). */
  refDistance: 14,
  rolloff: 0.045,
  /** Beyond this distance (m) a positional sound is not played at all. */
  maxDistance: 170,
  /** Stereo pan = sin(angle to the listener's right) · this, at most. */
  maxPan: 0.8,
  /** A cue is not retriggered inside this window (ms): protects against event bursts. */
  defaultCooldownMs: 60,
  /** Sample rate of the code-generated sounds and music (Hz). */
  synthRate: 22050,
  /** Stinger fade-out of the running loop (s) and the loop level while a stinger plays. */
  stingerFadeSec: 0.6,
  /** Priorities (higher survives voice stealing). */
  priority: { announce: 100, ui: 90, hero: 70, structure: 60, spell: 55, combat: 40, ambient: 20 },
  /** Variation: playback-rate jitter ±fraction. */
  rateJitter: 0.06,
  /** Core counts as "low" below this HP fraction (announcement, §14.2). */
  coreLowFraction: 0.25,
} as const;

/** Music loop and stinger timing (generated in code, `audio/music.ts`). */
export const MUSIC = {
  prep: { bpm: 84, bars: 8 },
  battle: { bpm: 120, bars: 8 },
  overtime: { bpm: 148, bars: 8 },
  victory: { sec: 5 },
  defeat: { sec: 5 },
} as const;

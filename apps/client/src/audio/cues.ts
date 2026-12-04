/**
 * Cue table (TECH_PLAN §14.2): channel, priority, cooldown and optional CC0 sample files
 * (`public/audio/<file>.ogg`, credited in docs/CREDITS.md). A cue without files, or whose files
 * fail to load, plays its generated recipe (`synth.ts`).
 */
import { AUDIO, type AudioChannel } from '@siege/shared';
import { RECIPES } from './synth';

export interface CueDef {
  channel: AudioChannel;
  priority: number;
  /** Positional cues are attenuated and panned by the distance to the listener. */
  positional: boolean;
  gain: number;
  cooldownMs?: number;
  /** Sample variants; one is picked at random. */
  files?: readonly string[];
}

const P = AUDIO.priority;
const sfx = (
  priority: number,
  gain = 1,
  files?: readonly string[],
  cooldownMs?: number,
): CueDef => ({
  channel: 'sfx',
  priority,
  positional: true,
  gain,
  files,
  cooldownMs,
});
const ui = (gain = 0.8, files?: readonly string[]): CueDef => ({
  channel: 'ui',
  priority: P.ui,
  positional: false,
  gain,
  files,
});

export const CUES = {
  swing: sfx(P.combat, 0.5, ['swing1', 'swing2', 'swing3'], 90),
  sword_hit: sfx(P.combat, 0.8, ['k_chop', 'k_metalPot1', 'k_metalPot2', 'k_knifeSlice'], 70),
  shield_block: sfx(P.combat, 0.8, ['k_metalPot3', 'k_metalLatch'], 90),
  arrow_release: sfx(P.combat, 0.5, undefined, 70),
  arrow_impact: sfx(P.combat, 0.6, undefined, 70),
  bolt_release: sfx(P.structure, 0.8, undefined, 120),
  catapult_launch: sfx(P.structure, 1, undefined, 200),
  stone_impact: sfx(P.structure, 1, undefined, 150),
  ram_thud: sfx(P.structure, 1, ['k_doorClose_1', 'k_doorClose_2'], 250),
  wall_hit: sfx(P.structure, 0.8, ['k_doorClose_2'], 120),
  wall_crumble: sfx(P.structure, 0.9, undefined, 250),
  wall_collapse: sfx(P.hero, 1, undefined, 400),
  gate_breach: sfx(P.hero, 1, ['gate'], 400),
  wood_creak: sfx(P.structure, 0.7, ['k_creak1', 'k_creak2'], 300),
  tower_dock: sfx(P.structure, 1, undefined, 300),
  trap_spikes: sfx(P.structure, 0.9, undefined, 150),
  trap_oil: sfx(P.structure, 0.9, undefined, 300),
  trap_ice: sfx(P.structure, 0.9, undefined, 300),
  trapdoor: sfx(P.structure, 0.9, undefined, 300),
  spell_fire: sfx(P.spell, 1, undefined, 300),
  spell_ice: sfx(P.spell, 1, undefined, 300),
  spell_meteor: sfx(P.spell, 1, undefined, 400),
  spell_cast: sfx(P.spell, 0.7, ['magic1', 'spell'], 150),
  war_cry: sfx(P.hero, 0.9, undefined, 400),
  explosion: sfx(P.spell, 1, undefined, 200),
  troll_roar: sfx(P.hero, 0.9, ['troll1', 'troll2'], 500),
  death_unit: sfx(P.combat, 0.5, undefined, 120),
  death_hero: sfx(P.hero, 0.9, undefined, 300),
  tunnel_rumble: sfx(P.structure, 0.8, undefined, 1000),
  build_done: sfx(P.structure, 0.7, undefined, 150),
  hero_spawn: sfx(P.hero, 0.8, undefined, 300),
  charge_plant: sfx(P.structure, 0.7, undefined, 150),
  knock: sfx(P.combat, 0.7, undefined, 120),
  bark_charge: {
    channel: 'voice',
    priority: P.hero,
    positional: false,
    gain: 0.8,
    cooldownMs: 600,
  },
  horn: { channel: 'voice', priority: P.announce, positional: false, gain: 0.9, cooldownMs: 800 },
  alarm: { channel: 'voice', priority: P.announce, positional: false, gain: 0.8, cooldownMs: 800 },
  coin: ui(0.6, ['ui2']),
  ui_click: ui(0.7, ['ui1']),
  ui_confirm: ui(0.8, ['ui3']),
  ui_error: ui(0.8),
  ui_back: ui(0.6),
  /** K1: a unit acknowledges an order (own orders only). */
  unit_ack: { ...ui(0.55), cooldownMs: 120 },
} as const satisfies Record<string, CueDef>;

export type CueId = keyof typeof CUES;
export const CUE_IDS = Object.keys(CUES) as CueId[];

/** Every cue must have a generated recipe, so nothing is ever silent. */
export function missingRecipes(): string[] {
  return CUE_IDS.filter((id) => !RECIPES[id]);
}

/** Sample files to preload (deduplicated). */
export function sampleFiles(): string[] {
  const out = new Set<string>();
  for (const id of CUE_IDS) for (const f of (CUES[id] as CueDef).files ?? []) out.add(f);
  return [...out];
}

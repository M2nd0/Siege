/**
 * SimEvent → sound cues (TECH_PLAN §14.2). Pure: the entity lookups come in through `ctx`.
 * Announcement cues (horn, alarm) come from the announcer reducer, not from here.
 */
import type { PlayerIdx, Side } from '@siege/shared';
import type { SimEvent } from '@siege/sim';
import type { CueId } from './cues';

export interface CueRequest {
  cue: CueId;
  /** World position for positional cues. */
  x?: number;
  z?: number;
}

export interface EventCtx {
  side: Side;
  me: PlayerIdx;
  /** Entity type name by id (`archer`, `map_gate`, `spikes`, …). */
  typeOf(id: number): string | undefined;
  /** `Unit`, `Hero`, `Structure`, … */
  kindOf(id: number): string | undefined;
  posOf(id: number): { x: number; z: number } | undefined;
}

const RANGED_UNITS = new Set(['archer', 'crossbowman', 'sniper']);
const BOLT_TOWERS = new Set(['ballista']);

/** What an attacker sounds like when it starts an attack. */
function attackCue(type: string | undefined): CueId {
  if (!type) return 'swing';
  if (RANGED_UNITS.has(type) || type === 'arrowTower') return 'arrow_release';
  if (BOLT_TOWERS.has(type)) return 'bolt_release';
  if (type === 'catapult') return 'catapult_launch';
  if (type === 'magicTower') return 'spell_cast';
  if (type === 'ram') return 'knock';
  if (type === 'troll') return 'troll_roar';
  return 'swing';
}

/** What a hit sounds like, from the attacker and the target. */
function impactCue(src: string | undefined, target: string | undefined): CueId | null {
  if (target?.startsWith('map_') || target === 'core' || isStructure(target)) {
    if (src === 'ram') return 'ram_thud';
    if (src === 'catapult') return 'stone_impact';
    return 'wall_hit';
  }
  if (src === 'catapult') return 'stone_impact';
  if (src && (RANGED_UNITS.has(src) || src === 'arrowTower' || src === 'ballista'))
    return 'arrow_impact';
  if (target === 'shieldbearer') return 'shield_block';
  return 'sword_hit';
}

const STRUCTURES = new Set([
  'arrowTower',
  'ballista',
  'magicTower',
  'listeningPost',
  'woodWall',
  'stoneWall',
  'gate',
  'reinforcementGate',
  'ladder',
]);
const isStructure = (t: string | undefined): boolean => !!t && STRUCTURES.has(t);

const HERO_CUES: Partial<Record<string, CueId>> = {
  sword: 'swing',
  dagger: 'swing',
  shieldBash: 'shield_block',
  bow: 'arrow_release',
  bolt: 'bolt_release',
  volley: 'arrow_release',
  fireArrow: 'arrow_release',
  arrowRain: 'arrow_release',
  fireball: 'spell_fire',
  iceBlast: 'spell_ice',
  meteor: 'spell_meteor',
  warCry: 'war_cry',
  charge: 'war_cry',
  smokeBomb: 'spell_cast',
  plantCharge: 'charge_plant',
  layTrap: 'build_done',
  disarmTraps: 'ui_click',
  sabotage: 'build_done',
  dodge: 'swing',
};

const TRAP_CUES: Record<string, CueId> = {
  spikes: 'trap_spikes',
  burningOil: 'trap_oil',
  iceRune: 'trap_ice',
  trapdoor: 'trapdoor',
};

const ABILITY_CUES = {
  fireRain: 'spell_fire',
  freezeWall: 'spell_ice',
  summonTroll: 'troll_roar',
} as const;

/** Cues for one event (empty for events without a sound). */
export function cuesForEvent(ev: SimEvent, ctx: EventCtx): CueRequest[] {
  switch (ev.t) {
    case 'damage': {
      const cue = impactCue(ev.sourceId ? ctx.typeOf(ev.sourceId) : undefined, ctx.typeOf(ev.id));
      return cue ? [{ cue, x: ev.x, z: ev.z }] : [];
    }
    case 'attack': {
      const p = ctx.posOf(ev.id);
      return [{ cue: attackCue(ctx.typeOf(ev.id)), x: p?.x, z: p?.z }];
    }
    case 'knockback': {
      const p = ctx.posOf(ev.id);
      return [{ cue: 'knock', x: p?.x, z: p?.z }];
    }
    case 'death': {
      const p = ctx.posOf(ev.id);
      if (ev.structure) {
        return [{ cue: ev.structure === 'core' ? 'explosion' : 'wall_collapse', x: p?.x, z: p?.z }];
      }
      const t = ctx.typeOf(ev.id);
      const cue: CueId =
        t === 'troll' ? 'troll_roar' : ctx.kindOf(ev.id) === 'Hero' ? 'death_hero' : 'death_unit';
      return [{ cue, x: p?.x, z: p?.z }];
    }
    case 'structure_stage': {
      const p = ctx.posOf(ev.id);
      return ev.stage > 0 ? [{ cue: 'wall_crumble', x: p?.x, z: p?.z }] : [];
    }
    case 'breach': {
      const p = ctx.posOf(ev.id);
      return [{ cue: 'gate_breach', x: p?.x, z: p?.z }];
    }
    case 'wave_sent':
      return ctx.side === 'ATT' ? [{ cue: 'bark_charge' }] : [];
    case 'ladder_placed':
    case 'tower_docked': {
      const p = ctx.posOf(ev.id);
      return [{ cue: ev.t === 'ladder_placed' ? 'wood_creak' : 'tower_dock', x: p?.x, z: p?.z }];
    }
    case 'tunnel_open':
      return [{ cue: 'tunnel_rumble' }];
    case 'trap_triggered': {
      const t = ctx.typeOf(ev.id);
      const p = ctx.posOf(ev.id);
      return [{ cue: (t && TRAP_CUES[t]) || 'trap_spikes', x: p?.x, z: p?.z }];
    }
    case 'ability':
      return [{ cue: ABILITY_CUES[ev.ability], x: ev.x, z: ev.z }];
    case 'rebuilt': {
      const p = ctx.posOf(ev.id);
      return [{ cue: 'build_done', x: p?.x, z: p?.z }];
    }
    case 'reinforcements': {
      const p = ctx.posOf(ev.gateId);
      return [{ cue: 'bark_charge', x: p?.x, z: p?.z }];
    }
    case 'hero_spawn':
      return [{ cue: 'hero_spawn', x: ev.x, z: ev.z }];
    case 'hero_ability': {
      const cue = HERO_CUES[ev.ability];
      return cue ? [{ cue, x: ev.x, z: ev.z }] : [];
    }
    case 'charge_planted':
      return [{ cue: 'charge_plant', x: ev.x, z: ev.z }];
    case 'charge_exploded':
      return [{ cue: 'explosion', x: ev.x, z: ev.z }];
    case 'bounty':
      return ev.side === ctx.side ? [{ cue: 'coin' }] : [];
    default:
      return [];
  }
}

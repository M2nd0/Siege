/**
 * Balance config (TECH_PLAN §6). Every tunable gameplay number lives under this folder.
 * Gameplay code imports these objects; nothing else stores the values.
 */
import { ABILITIES } from './abilities';
import { BOT } from './bot';
import { BUILDINGS, CAMP } from './buildings';
import { CAMERA, CLIENT, NET, RENDER, UI } from './client';
import { COMBAT } from './combat';
import { ECONOMY, STRUCTURE_BOUNTY_CLASS } from './economy';
import { FOG } from './fog';
import { GLOBAL, WHEEL } from './global';
import { HERO, HERO_ABILITIES, HERO_AI, HERO_CLASS_STATS } from './heroes';
import { MOVEMENT } from './movement';
import { NAV } from './nav';
import { RANKED } from './ranked';
import { LADDER, SIEGE_TOWER, TUNNEL, UNIT_RULES, WAVES } from './siege';
import {
  PLACEMENT_ZONES,
  REINFORCEMENTS,
  STRUCTURE_STAGE_THRESHOLDS,
  STRUCTURE_STATS,
} from './structures';
import { UNIT_STATS, VS_TYPE_MULT } from './units';

export * from './abilities';
export * from './audio';
export * from './bot';
export * from './buildings';
export * from './client';
export * from './combat';
export * from './economy';
export * from './fog';
export * from './global';
export * from './heroes';
export * from './movement';
export * from './nav';
export * from './ranked';
export * from './siege';
export * from './structures';
export * from './units';

export const SIM = {
  /** Fixed simulation step in seconds (20 Hz). */
  TICK_DT: 0.05,
  /** Hero movement substep rate in Hz (TECH_PLAN §7.1). */
  HERO_SUBSTEP_HZ: 60,
} as const;

/** Every balance table in one object (config snapshot test, tooling). */
export const BALANCE = {
  SIM,
  GLOBAL,
  WHEEL,
  ECONOMY,
  STRUCTURE_BOUNTY_CLASS,
  BUILDINGS,
  CAMP,
  UNIT_STATS,
  VS_TYPE_MULT,
  STRUCTURE_STATS,
  STRUCTURE_STAGE_THRESHOLDS,
  PLACEMENT_ZONES,
  REINFORCEMENTS,
  ABILITIES,
  WAVES,
  LADDER,
  SIEGE_TOWER,
  TUNNEL,
  UNIT_RULES,
  FOG,
  NAV,
  MOVEMENT,
  COMBAT,
  HERO,
  HERO_CLASS_STATS,
  HERO_ABILITIES,
  HERO_AI,
  BOT,
  CLIENT,
  NET,
  RANKED,
  CAMERA,
  RENDER,
  UI,
} as const;

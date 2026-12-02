import { isUnlocked } from '../economy/tech';
import {
  ABILITIES,
  ABILITY_IDS,
  GLOBAL,
  UNIT_STATS,
  inRect,
  reject,
  type AbilityId,
  type CommandResult,
  type EntityId,
  type Vec2,
} from '@siege/shared';
import { applyStatus } from '../combat/status';
import { spend } from '../economy/economy';
import { distToRect, isStructureTargetable } from '../structures/structures';
import { openSpotNear } from '../units/guards';
import { spawnUnit } from '../units/spawn';
import { livePop } from '../waves/waves';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks } from '../time';
import { spawnAreaEffect } from './areaEffects';

/** ATT ability loadout and cooldowns (TECH_PLAN §5.6, §6.5, §18.1). */
export interface AbilitiesState {
  /** Picked in PREP; null = the default loadout. */
  loadout: AbilityId[] | null;
  readyTick: Record<AbilityId, number>;
}

export function newAbilities(): AbilitiesState {
  return { loadout: null, readyTick: { fireRain: 0, freezeWall: 0, summonTroll: 0 } };
}

export const loadoutOf = (world: World): readonly AbilityId[] =>
  world.abilities.loadout ?? ABILITIES.defaultLoadout;

const IDS: readonly string[] = ABILITY_IDS;

/** `pickAbilities{a,b}` (ATT, PREP): 2 of the 3 abilities. */
export function pickAbilities(world: World, a: string, b: string): CommandResult {
  if (world.phase !== 'PREP') return reject('phase');
  if (!IDS.includes(a) || !IDS.includes(b) || a === b) return reject('abilities');
  world.abilities.loadout = [a as AbilityId, b as AbilityId];
  return { ok: true };
}

const WALL_TYPES: readonly string[] = [
  'map_wall',
  'map_wall_weak',
  'map_inner_wall',
  'map_gate',
  'map_inner_gate',
  'woodWall',
  'stoneWall',
  'gate',
];

const isWallOrGate = (s: StructureEntity): boolean => WALL_TYPES.includes(s.type);

function insideCastle(world: World, p: Vec2): boolean {
  return inRect(world.map.def.outerWall.rect, Math.floor(p.x), Math.floor(p.z));
}

function freezeWall(world: World, seg: StructureEntity): void {
  const cfg = ABILITIES.freezeWall;
  const now = world.tick;
  const segments: StructureEntity[] = [];
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || e.side !== 'DEF' || !isStructureTargetable(e)) continue;
    if (isWallOrGate(e) && distToRect(seg.pos.x, seg.pos.z, e.rect) <= cfg.radius) segments.push(e);
    else if (e.turret && distToRect(e.pos.x, e.pos.z, seg.rect) <= cfg.radius) {
      applyStatus(e.statuses, 'stun', now, secondsToTicks(cfg.towerDisable), 1);
    }
  }
  for (const s of segments) {
    applyStatus(s.statuses, 'vulnerable', now, secondsToTicks(cfg.duration), cfg.vulnerable);
  }
  for (const u of world.entities.values()) {
    if (u.kind !== 'Unit' || !u.alive || u.side !== 'DEF') continue;
    if (segments.some((s) => distToRect(u.pos.x, u.pos.z, s.rect) <= 0)) {
      applyStatus(u.statuses, 'stun', now, secondsToTicks(cfg.defStun), 1);
    }
  }
}

/**
 * `castAbility{ability, point, structureId?}` (TECH_PLAN §6.5): ATT, BATTLE/OVERTIME, only
 * abilities in the loadout, gold and cooldown checked.
 */
export function castAbility(
  world: World,
  ability: string,
  point: Vec2,
  structureId: EntityId | 0 = 0,
): CommandResult {
  if (world.phase !== 'BATTLE' && world.phase !== 'OVERTIME') return reject('phase');
  if (!IDS.includes(ability)) return reject('ability');
  const id = ability as AbilityId;
  if (!loadoutOf(world).includes(id)) return reject('not_in_loadout');
  if (!isUnlocked(world, 'ATT', id)) return reject('locked');
  if (world.tick < world.abilities.readyTick[id]) return reject('cooldown');
  const cfg = ABILITIES[id];
  if (world.economy.ATT.gold < cfg.cost) return reject('gold');
  const N = world.map.size;
  if (!(point.x >= 0 && point.z >= 0 && point.x < N && point.z < N)) return reject('point');
  const now = world.tick;
  let target: EntityId | 0 = 0;
  let at = point;
  if (id === 'fireRain') {
    if (!world.vis.isVisible('ATT', point.x, point.z) && !insideCastle(world, point)) {
      return reject('no_vision');
    }
    const fr = ABILITIES.fireRain;
    const start = now + secondsToTicks(fr.telegraph);
    spend(world, 'ATT', cfg.cost);
    spawnAreaEffect(world, 'fireRain', 'ATT', 0, point.x, point.z, fr.radius, {
      startTick: start,
      endTick: start + secondsToTicks(fr.duration),
      unitDps: fr.unitDps,
      structureDps: fr.structureDps,
      onlyLayer: null,
    });
  } else if (id === 'freezeWall') {
    const s = structureId ? world.entities.get(structureId) : undefined;
    if (
      !s ||
      s.kind !== 'Structure' ||
      s.side !== 'DEF' ||
      !isStructureTargetable(s) ||
      !isWallOrGate(s)
    ) {
      return reject('target');
    }
    spend(world, 'ATT', cfg.cost);
    freezeWall(world, s);
    target = s.id;
    at = { x: s.pos.x, z: s.pos.z };
  } else {
    if (!world.vis.isVisible('ATT', point.x, point.z) || insideCastle(world, point)) {
      return reject('point');
    }
    if (!world.nav.isOpen(world.nav.nodeAt(0, point.x, point.z), 'ATT')) return reject('point');
    if (livePop(world) + UNIT_STATS.troll.pop > GLOBAL.maxAttackerPop) return reject('pop_limit');
    spend(world, 'ATT', cfg.cost);
    const p = openSpotNear(world, point.x, point.z, 'ATT');
    target = spawnUnit(world, 'troll', 'ATT', p.x, p.z).id;
  }
  world.abilities.readyTick[id] = now + secondsToTicks(cfg.cooldown);
  world.events.push({ t: 'ability', ability: id, x: at.x, z: at.z, targetId: target });
  return { ok: true, id: target || undefined };
}

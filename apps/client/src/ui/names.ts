/** Display names and tooltips (presentation only; numbers come from the balance config). */
import {
  BUILDINGS,
  ECONOMY,
  HERO,
  HERO_ABILITIES,
  HERO_CLASS_STATS,
  STRUCTURE_STATS,
  UNIT_STATS,
  WATCH_TOWER,
  WORKERS,
  type BuildingType,
  type BuiltStructureType,
  type HeroClass,
  type UnitType,
} from '@siege/shared';

const OVERRIDES: Record<string, string> = {
  map_wall: 'Wall segment',
  map_wall_weak: 'Weak wall segment',
  map_gate: 'Main gate',
  map_inner_wall: 'Keep wall',
  map_inner_gate: 'Keep gate',
  core: 'Heart of the Castle',
  fireRain: 'Fire Rain',
  freezeWall: 'Freeze Wall',
  summonTroll: 'Summon Troll',
  nearest_structure: 'Nearest structure',
};

/** `archeryRange` → "Archery Range". */
export function nameOf(id: string): string {
  return OVERRIDES[id] ?? id.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

export function fmtTime(s: number): string {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** Hero tooltip lines (TECH_PLAN §7.2). */
export function heroTooltip(c: HeroClass): string[] {
  const st = HERO_CLASS_STATS[c];
  const head = `${HERO.cost} gold · HP ${st.hp}${st.armor ? ` · armor ${Math.round(st.armor * 100)} %` : ''} · speed ${st.speed}`;
  switch (c) {
    case 'knight': {
      const a = HERO_ABILITIES.knight;
      return [
        head,
        `LMB sword ${a.sword.damage} dmg · RMB block −${Math.round(a.block.reduction * 100)} %`,
        `Q Shield Bash ${a.shieldBash.damage} dmg, stun ${a.shieldBash.stun} s (cd ${a.shieldBash.cooldown} s)`,
      ];
    }
    case 'archer': {
      const a = HERO_ABILITIES.archer;
      return [
        head,
        `LMB charged bow ${a.bow.minDamage}–${a.bow.maxDamage} dmg · RMB aim`,
        `Q Volley ${a.volley.arrows}×${a.volley.damage} (cd ${a.volley.cooldown} s)`,
      ];
    }
    case 'mage': {
      const a = HERO_ABILITIES.mage;
      return [
        head,
        `LMB magic bolt ${a.bolt.damage} dmg · RMB aim reticle`,
        `Q Fireball ${a.fireball.damage} dmg r${a.fireball.radius} (cd ${a.fireball.cooldown} s)`,
      ];
    }
    case 'thief': {
      const a = HERO_ABILITIES.thief;
      return [
        head,
        `LMB dagger ${a.dagger.damage} dmg, backstab ×${a.dagger.backstab} · RMB focus (traps)`,
        `Q ATT Disarm Traps / DEF Lay Trap (cd ${a.disarmTraps.cooldown}/${a.layTrap.cooldown} s)`,
      ];
    }
  }
}

/** What a defender structure does (presentation only; numbers come from the balance config). */
const STRUCTURE_INFO: Record<BuiltStructureType, string> = {
  arrowTower: 'Fires arrows at attackers in range. Cheap and fast, best against infantry.',
  ballista: 'Heavy bolts with long range. Strong against siege machines and towers.',
  magicTower: 'Magic bolts that hit several attackers at once and slow them.',
  listeningPost: 'Detects enemy sappers digging a tunnel nearby.',
  spikes: 'Hidden trap. Damages attackers that walk over it.',
  burningOil: 'Trap that sets the ground ablaze under attackers, then reloads.',
  iceRune: 'Trap that freezes and slows attackers around it.',
  trapdoor: 'Hidden trap. Drops attackers that step on it; has limited charges.',
  woodWall: 'Cheap wall that blocks the way. Can be upgraded to stone.',
  stoneWall: 'Sturdy stone wall. Hard for rams and catapults to break.',
  gate: 'Gate your own units pass through. Attackers must break it.',
  reinforcementGate: 'Spawn point for guards and reinforcements inside the castle.',
};

const UNIT_INFO: Record<UnitType, string> = {
  swordsman: 'Basic melee infantry.',
  shieldbearer: 'Armoured front-liner that soaks up arrows.',
  archer: 'Ranged infantry.',
  ram: 'Siege machine that smashes gates and walls.',
  catapult: 'Siege machine that lobs stones at structures from afar.',
  sapper: 'Digs a tunnel under the wall.',
  pontooner:
    'Unarmed. Send it to the water’s edge: it is used up and lays a pontoon bridge over the moat until defenders destroy it. Only light units may cross; a siege machine sinks it.',
  sniper: 'Long-range marksman.',
  troll: 'Boss unit.',
  footman: 'Defender melee guard.',
  crossbowman: 'Defender ranged guard. Shoots further from the wall.',
  priest: 'Heals nearby defenders.',
  wallArcher: 'Stands on one wall segment. Immortal; dies only when its wall falls.',
  worker: "Walks to damaged defender structures and repairs them. Dies with its masons' hut.",
};

const secs = (n: number): string => `${Math.round(n * 10) / 10} s`;

/** Tooltip lines of a defender structure: cost first, then what it does. */
export function structureTooltip(t: BuiltStructureType): string[] {
  const st = STRUCTURE_STATS[t];
  const lines = [`${st.cost} gold · HP ${st.hp}`, STRUCTURE_INFO[t]];
  if (st.damage > 0 && st.interval > 0) {
    lines.push(`Damage ${st.damage} every ${secs(st.interval)} · range ${st.range} m`);
  }
  if (st.trap) {
    const tr = st.trap;
    const bits = [
      tr.damage > 0 ? `damage ${tr.damage}` : '',
      tr.areaDps > 0 ? `burn ${tr.areaDps}/s for ${secs(tr.areaSeconds)}` : '',
    ];
    lines.push(
      [...bits.filter(Boolean), tr.charges > 0 ? `${tr.charges} charges` : 'unlimited uses'].join(
        ' · ',
      ),
    );
  }
  return lines;
}

/** Tooltip lines of a unit tile: cost, training time, stats. */
export function unitTooltip(t: UnitType): string[] {
  const st = UNIT_STATS[t];
  const lines = [`${st.cost} gold · produced in ${secs(ECONOMY.unitProduceSeconds)}`, UNIT_INFO[t]];
  const dmg = st.damage > 0 ? ` · damage ${st.damage} every ${secs(st.interval)}` : '';
  lines.push(`HP ${st.hp}${dmg} · range ${st.range} m · speed ${st.speed}`);
  return lines;
}

/** Tooltip lines of an economy / production building (Build tab). */
export function buildingTooltip(t: BuildingType): string[] {
  const d = BUILDINGS[t];
  const lines = [`${d.cost} gold · HP ${d.hp}`];
  if (t === 'watchTower') {
    lines.push(`Sees ${WATCH_TOWER.sight} m and shoots defenders within ${WATCH_TOWER.range} m.`);
    lines.push('Build it anywhere in or around the forest to scout.');
  } else if (t === 'masonHut') {
    lines.push(`Trains up to ${WORKERS.perHut} workers that repair damaged structures.`);
    lines.push('Workers repair for gold; they die if the hut falls.');
  } else if (t === 'championTent' || t === 'heroHall') {
    lines.push(`Recruits your hero (${HERO.cost} gold): knight, archer, mage or thief.`);
    lines.push('One hero at a time; select the building to pick the class.');
  } else if (d.role === 'economy') {
    lines.push(`Earns ${d.income} gold per second (each further one earns less).`);
  } else {
    lines.push(`Unlocks: ${d.unlocks.map((u) => nameOf(u)).join(', ')}.`);
    lines.push('Units bought from it are produced here, each in its own queue.');
  }
  if (d.requires) lines.push(`Requires ${nameOf(d.requires)}.`);
  if (d.limit > 0) lines.push(`Limit ${d.limit}.`);
  lines.push('Built instantly.');
  return lines;
}

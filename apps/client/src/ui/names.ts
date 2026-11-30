/** Display names and tooltips (presentation only; numbers come from the balance config). */
import { HERO_ABILITIES, HERO_CLASS_STATS, type HeroClass } from '@siege/shared';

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

/** `ladderBearer` → "Ladder Bearer". */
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
  const head = `HP ${st.hp}${st.armor ? ` · armor ${Math.round(st.armor * 100)} %` : ''} · speed ${st.speed}`;
  switch (c) {
    case 'knight': {
      const a = HERO_ABILITIES.knight;
      return [
        head,
        `LMB sword ${a.sword.damage} dmg · RMB block −${Math.round(a.block.reduction * 100)} %`,
        `Q Shield Bash ${a.shieldBash.damage} dmg, stun ${a.shieldBash.stun} s (cd ${a.shieldBash.cooldown} s)`,
        `E War Cry +${Math.round(a.warCry.damage * 100)} % dmg r${a.warCry.radius} (cd ${a.warCry.cooldown} s)`,
        `R Charge ${a.charge.unitDamage} dmg, ${a.charge.structureDamage} vs walls (cd ${a.charge.cooldown} s)`,
      ];
    }
    case 'archer': {
      const a = HERO_ABILITIES.archer;
      return [
        head,
        `LMB charged bow ${a.bow.minDamage}–${a.bow.maxDamage} dmg · RMB aim`,
        `Q Volley ${a.volley.arrows}×${a.volley.damage} (cd ${a.volley.cooldown} s)`,
        `E Fire Arrow ${a.fireArrow.damage} + burn (cd ${a.fireArrow.cooldown} s)`,
        `R Arrow Rain r${a.arrowRain.radius}, ${a.arrowRain.dps} dps (cd ${a.arrowRain.cooldown} s)`,
      ];
    }
    case 'mage': {
      const a = HERO_ABILITIES.mage;
      return [
        head,
        `LMB magic bolt ${a.bolt.damage} dmg · RMB aim reticle`,
        `Q Fireball ${a.fireball.damage} dmg r${a.fireball.radius} (cd ${a.fireball.cooldown} s)`,
        `E Ice Blast slow ${Math.round(a.iceBlast.slow * 100)} %, stun (cd ${a.iceBlast.cooldown} s)`,
        `R Meteor ${a.meteor.unitDamage}/${a.meteor.structureDamage} dmg (cd ${a.meteor.cooldown} s)`,
      ];
    }
    case 'thief': {
      const a = HERO_ABILITIES.thief;
      return [
        head,
        `LMB dagger ${a.dagger.damage} dmg, backstab ×${a.dagger.backstab} · RMB focus (traps)`,
        `Q ATT Disarm Traps / DEF Lay Trap (cd ${a.disarmTraps.cooldown}/${a.layTrap.cooldown} s)`,
        `E Sabotage tower/gate or siege machine (cd ${a.sabotage.cooldown} s)`,
        `R Smoke Bomb ${a.smokeBomb.seconds} s; near the core: Plant Charge ${a.plantCharge.coreDamage} dmg`,
      ];
    }
  }
}

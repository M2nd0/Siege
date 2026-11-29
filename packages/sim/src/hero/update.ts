import { HERO, HERO_ABILITIES, HERO_CLASS_STATS, HeroButton, type HeroInput } from '@siege/shared';
import { hasStatus, statusA } from '../combat/status';
import { setGateOpen } from '../structures/structures';
import { secondsToTicks, TICK_DT } from '../time';
import type { HeroEntity } from '../world/entities';
import type { World } from '../world/world';
import {
  aimPoint,
  boltAttack,
  castHeroAbility,
  channelStep,
  chargeStep,
  daggerAttack,
  focusStep,
  releaseBow,
  swordAttack,
  volleyStep,
  type Slot,
} from './abilities';
import { heroAiThink } from './ai';
import { displaceHeroBody, stepHeroBody, type HeroEnv, type HeroStepParams } from './controller';
import { worldHeroEnv } from './env';
import { collectHeroes, updateHeroModes, updateRespawns } from './state';

/** Aim range used for the crosshair point of each class's Q / E / R (TECH_PLAN §7.2). */
const AIM_RANGE: Record<HeroEntity['heroClass'], Record<Slot, number>> = {
  knight: { Q: 3, E: 10, R: 12 },
  archer: {
    Q: 50,
    E: 50,
    R: HERO_ABILITIES.archer.arrowRain.range,
  },
  mage: {
    Q: HERO_ABILITIES.mage.fireball.range,
    E: HERO_ABILITIES.mage.iceBlast.range,
    R: HERO_ABILITIES.mage.meteor.range,
  },
  thief: { Q: 8, E: 5, R: 6 },
};

/** Controller parameters from class stats, statuses, RMB and forced movement. */
export function heroStepParams(world: World, h: HeroEntity, inp: HeroInput): HeroStepParams {
  const st = HERO_CLASS_STATS[h.heroClass];
  const now = world.tick;
  const rmb = (inp.buttons & HeroButton.RMB) !== 0;
  let mult = (1 - statusA(h.statuses, 'slow', now)) * (1 + statusA(h.statuses, 'buff', now));
  if (rmb) mult *= st.rmbMoveMult;
  let forced: { x: number; z: number } | null = null;
  const dash = h.hc.dash;
  if (dash && now < dash.untilTick) {
    const c = HERO_ABILITIES.knight.charge;
    const s = c.distance / c.seconds;
    forced = { x: dash.dirX * s, z: dash.dirZ * s };
  } else if (h.hc.knock && now < h.hc.knock.untilTick) {
    // Knocked: no own movement; the displacement is applied per tick by `updateHeroes`.
    forced = { x: 0, z: 0 };
  }
  return {
    side: h.side,
    speed: st.speed,
    sprintSpeed: st.sprintSpeed,
    speedMult: mult,
    canSprint: !rmb,
    frozen: hasStatus(h.statuses, 'stun', now) || h.hc.channel !== null,
    forcedVel: forced,
    passUnits: dash !== null && now < dash.untilTick,
  };
}

function syncFromBody(h: HeroEntity): void {
  const b = h.body;
  h.pos.x = b.x;
  h.pos.y = b.y;
  h.pos.z = b.z;
  h.layer = b.layer;
  h.rot = b.yaw;
  h.vel.x = b.vx;
  h.vel.z = b.vz;
}

/** Runs one input frame: movement, then LMB / RMB / Q / E / R (TECH_PLAN §7.1, §7.2). */
export function processHeroInput(world: World, env: HeroEnv, h: HeroEntity, inp: HeroInput): void {
  if (!h.alive) return;
  const params = heroStepParams(world, h, inp);
  const res = stepHeroBody(env, h.body, inp, params);
  syncFromBody(h);
  if (res.dodged) {
    h.hc.iframeUntil = world.tick + Math.max(1, secondsToTicks(HERO.dodgeIframes));
    world.events.push({
      t: 'hero_ability',
      heroId: h.id,
      ability: 'dodge',
      x: h.pos.x,
      y: h.pos.y,
      z: h.pos.z,
      tx: h.pos.x + h.body.dodgeDirX * HERO.dodgeDistance,
      tz: h.pos.z + h.body.dodgeDirZ * HERO.dodgeDistance,
    });
  }
  if (h.hc.dash) chargeStep(world, h, res.hitBoxes);
  const prev = h.hc.buttons;
  const btn = h.body.prevButtons;
  h.hc.buttons = btn;
  const pressed = btn & ~prev;
  const released = prev & ~btn;
  if (params.frozen || h.body.climb || !h.alive) {
    h.hc.chargeSince = -1;
    return;
  }
  const lmb = (btn & HeroButton.LMB) !== 0;
  const rmb = (btn & HeroButton.RMB) !== 0;
  if (!res.sprinting) {
    switch (h.heroClass) {
      case 'knight':
        if (lmb && !rmb) swordAttack(world, h);
        break;
      case 'archer':
        if (released & HeroButton.LMB && h.hc.chargeSince >= 0) {
          releaseBow(world, h, h.body.time - h.hc.chargeSince);
          h.hc.chargeSince = -1;
        } else if (lmb && h.hc.chargeSince < 0 && world.tick >= h.hc.nextAttackTick) {
          h.hc.chargeSince = h.body.time;
        }
        break;
      case 'mage':
        if (lmb) boltAttack(world, h);
        break;
      case 'thief':
        if (lmb) daggerAttack(world, h);
        break;
    }
  }
  if (h.heroClass === 'thief' && rmb) focusStep(world, h);
  const slots: [number, Slot][] = [
    [HeroButton.Q, 'Q'],
    [HeroButton.E, 'E'],
    [HeroButton.R, 'R'],
  ];
  for (const [bit, slot] of slots) {
    if (pressed & bit)
      castHeroAbility(world, h, slot, aimPoint(world, h, AIM_RANGE[h.heroClass][slot]));
  }
}

/** Closes gates whose sabotage timer ran out. */
function closeSabotagedGates(world: World): void {
  for (const e of world.entities.values()) {
    if (e.kind === 'Structure' && e.openUntil >= 0 && world.tick >= e.openUntil) {
      e.openUntil = -1;
      setGateOpen(world, e, false);
    }
  }
}

/** Regeneration: 2 % maxHp/s once no damage was taken for 5 s (TECH_PLAN §7.3). */
function regen(world: World, h: HeroEntity): void {
  if (h.hp >= h.maxHp) return;
  if (world.tick - h.hc.lastDamageTick < secondsToTicks(HERO.regenDelay)) return;
  h.hp = Math.min(h.maxHp, h.hp + h.maxHp * HERO.regenPerSec * TICK_DT);
}

/**
 * Per-tick hero update: pending mode exits, respawns, then per hero: inputs (player-controlled:
 * the queued frames, at most 3 per tick plus a burst of 6; AI: three synthetic frames from the
 * hero AI), volleys, the Plant Charge channel, regeneration.
 */
export function updateHeroes(world: World): void {
  updateHeroModes(world);
  updateRespawns(world);
  closeSabotagedGates(world);
  world.heroList = collectHeroes(world);
  if (world.heroList.length === 0) return;
  const env = worldHeroEnv(world);
  for (const h of world.heroList) {
    if (!h.alive) continue;
    const slot = world.heroes.slots[h.owner];
    channelStep(world, h);
    if (h.controlled) {
      slot.credit = Math.min(HERO.inputBurst, slot.credit + HERO.inputsPerTick);
      while (slot.queue.length > 0 && slot.credit >= 1 && h.alive) {
        const inp = slot.queue.shift()!;
        slot.credit--;
        processHeroInput(world, env, h, inp);
        slot.ack = inp.seq;
      }
    } else {
      for (const inp of heroAiThink(world, env, h)) processHeroInput(world, env, h, inp);
    }
    if (!h.alive) continue;
    const kn = h.hc.knock;
    if (kn && world.tick < kn.untilTick && !h.body.climb) {
      displaceHeroBody(env, h.body, h.side, kn.vx * TICK_DT, kn.vz * TICK_DT);
      syncFromBody(h);
    }
    volleyStep(world, h);
    if (h.hc.dash && world.tick >= h.hc.dash.untilTick) h.hc.dash = null;
    if (h.hc.knock && world.tick >= h.hc.knock.untilTick) h.hc.knock = null;
    regen(world, h);
  }
  world.heroList = collectHeroes(world);
}

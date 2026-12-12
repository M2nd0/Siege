import {
  GLOBAL,
  HERO,
  HERO_CLASS_STATS,
  reject,
  sampleHeight,
  type CommandResult,
  type EntityId,
  type HeroClass,
  type HeroInput,
  type OwnHeroView,
  type PlayerIdx,
} from '@siege/shared';
import type { HeroEntity } from '../world/entities';
import type { World } from '../world/world';
import { secondsToTicks, TICK_DT } from '../time';
import { newHeroBody } from './controller';

/** Per-player hero bookkeeping for one round (TECH_PLAN §7.1, §11.5). */
export interface HeroSlot {
  player: PlayerIdx;
  heroClass: HeroClass | null;
  /** Current hero entity, 0 = none (not spawned / dead). */
  heroId: EntityId | 0;
  deaths: number;
  /** Tick the hero respawns, -1 = not waiting. */
  respawnTick: number;
  /** Hero mode: `on` = player-controlled; `exitAt` = pending exit (1.5 s bar), -1 = none. */
  mode: { on: boolean; lastToggleTick: number; exitAt: number };
  /** Inputs waiting to be processed (60 Hz frames). */
  queue: HeroInput[];
  /** Input token bucket: 3 per tick, burst 6 (TECH_PLAN §7.1 rates). */
  credit: number;
  /** Last processed input seq (snapshot `heroAck`). */
  ack: number;
  /** Highest seq queued so far (duplicates and stale inputs are dropped). */
  lastQueued: number;
}

export interface HeroesState {
  slots: [HeroSlot, HeroSlot];
}

function newSlot(player: PlayerIdx): HeroSlot {
  return {
    player,
    heroClass: null,
    heroId: 0,
    deaths: 0,
    respawnTick: -1,
    mode: { on: false, lastToggleTick: -1e9, exitAt: -1 },
    queue: [],
    credit: 0,
    ack: 0,
    lastQueued: 0,
  };
}

export function newHeroes(): HeroesState {
  return { slots: [newSlot(0), newSlot(1)] };
}

export function heroOf(world: World, player: PlayerIdx): HeroEntity | null {
  const id = world.heroes.slots[player].heroId;
  const e = id ? world.entities.get(id) : undefined;
  return e && e.kind === 'Hero' && e.alive ? e : null;
}

/** Alive heroes in id order (rebuilt each tick and on spawn). */
export function collectHeroes(world: World): HeroEntity[] {
  const out: HeroEntity[] = [];
  for (const s of world.heroes.slots) {
    const h = heroOf(world, s.player);
    if (h) out.push(h);
  }
  out.sort((a, b) => a.id - b.id);
  return out;
}

/** The player's own hero status for the HUD (`PlayerView.ownHero`, TECH_PLAN §11.5). */
export function ownHeroView(world: World, player: PlayerIdx): OwnHeroView | null {
  const slot = world.heroes.slots[player];
  if (!slot.heroClass) return null;
  const h = heroOf(world, player);
  const m = slot.mode;
  const left = (t: number): number => Math.max(0, t - world.tick) * TICK_DT;
  return {
    id: h ? h.id : 0,
    heroClass: slot.heroClass,
    alive: h !== null,
    respawnIn: slot.respawnTick >= 0 ? left(slot.respawnTick) : 0,
    heroMode: m.on,
    exitIn: m.exitAt >= 0 ? left(m.exitAt) : 0,
    toggleIn: left(m.lastToggleTick + secondsToTicks(GLOBAL.heroToggleCooldown)),
    deaths: slot.deaths,
    ack: slot.ack,
  };
}

/** Respawn delay after the n-th death of the round: 12, 14, 16, 18, 20, 20 … s (§6.1). */
export function respawnSeconds(deaths: number): number {
  return Math.min(
    GLOBAL.respawnMax,
    GLOBAL.respawnBase + GLOBAL.respawnPerDeath * Math.max(0, deaths - 1),
  );
}

/** Creates the hero of `player` at its side's spawn point (TECH_PLAN §7.1). */
export function spawnHero(world: World, player: PlayerIdx, heroClass: HeroClass): HeroEntity {
  const slot = world.heroes.slots[player];
  const side = world.sideOf[player];
  const st = HERO_CLASS_STATS[heroClass];
  const sp = HERO.spawn[side];
  const y = sampleHeight(world.map, sp.x, sp.z);
  // Face the castle centre (ATT) / the main gate (DEF).
  const yaw = side === 'ATT' ? -Math.PI / 2 : Math.PI / 2;
  const h: HeroEntity = {
    id: world.ids.next(),
    kind: 'Hero',
    heroClass,
    owner: player,
    side,
    pos: { x: sp.x, y, z: sp.z },
    rot: yaw,
    hp: st.hp,
    maxHp: st.hp,
    layer: 0,
    flags: 0,
    alive: true,
    radius: HERO.radius,
    armor: st.armor,
    statuses: {},
    vel: { x: 0, z: 0 },
    body: newHeroBody(sp.x, y, sp.z, yaw),
    controlled: slot.mode.on,
    hc: {
      nextAttackTick: 0,
      readyQ: 0,
      readyE: 0,
      readyR: 0,
      chargeSince: -1,
      buttons: 0,
      volley: null,
      dash: null,
      channel: null,
      iframeUntil: 0,
      lastDamageTick: -1e9,
      knock: null,
      trapIds: [],
    },
    ai: {
      mode: 'hold',
      anchor: { x: sp.x, z: sp.z, layer: 0 },
      order: null,
      targetId: 0,
      path: null,
      pathIdx: 0,
      pathGoal: -1,
      nextRepathTick: 0,
      bowSince: -1,
    },
  };
  world.entities.set(h.id, h);
  slot.heroClass = heroClass;
  slot.heroId = h.id;
  slot.respawnTick = -1;
  slot.queue.length = 0;
  world.heroList = collectHeroes(world);
  world.events.push({ t: 'hero_spawn', id: h.id, player, heroClass, x: sp.x, z: sp.z });
  return h;
}

/** Spawns both heroes at BATTLE start (picks are final after COUNTDOWN). */
export function spawnHeroes(world: World, picks: readonly (HeroClass | null)[]): void {
  for (const p of [0, 1] as const) {
    const c = picks[p];
    if (c && !heroOf(world, p)) spawnHero(world, p, c);
  }
}

/**
 * A hero died: forced back to commander mode, respawn after 12 s + 2 s per earlier death this
 * round, capped at 20 s (TECH_PLAN §6.1, §7.1, §11.5).
 */
export function onHeroKilled(world: World, h: HeroEntity): void {
  const slot = world.heroes.slots[h.owner];
  if (slot.heroId !== h.id) return;
  slot.deaths++;
  slot.heroId = 0;
  slot.respawnTick = world.tick + secondsToTicks(respawnSeconds(slot.deaths));
  slot.queue.length = 0;
  if (slot.mode.on) world.events.push({ t: 'hero_mode', player: h.owner, on: false });
  slot.mode.on = false;
  slot.mode.exitAt = -1;
}

/** Respawns heroes whose timer ran out. */
export function updateRespawns(world: World): void {
  for (const slot of world.heroes.slots) {
    if (slot.respawnTick >= 0 && world.tick >= slot.respawnTick && slot.heroClass) {
      spawnHero(world, slot.player, slot.heroClass);
    }
  }
}

/**
 * `heroMode{on}` (TECH_PLAN §5.9, §11.5): entering needs a live hero and the 3 s toggle
 * cooldown; leaving starts the 1.5 s exit bar (the hero stays player-controlled until it ends);
 * `on` during the bar cancels the exit.
 */
export function setHeroMode(world: World, player: PlayerIdx, on: boolean): CommandResult {
  const slot = world.heroes.slots[player];
  const m = slot.mode;
  const cooldown = secondsToTicks(GLOBAL.heroToggleCooldown);
  if (on) {
    if (m.on && m.exitAt >= 0) {
      m.exitAt = -1;
      return { ok: true };
    }
    if (m.on) return reject('already');
    if (!heroOf(world, player)) return reject('dead');
    if (world.tick - m.lastToggleTick < cooldown) return reject('cooldown');
    m.on = true;
    m.lastToggleTick = world.tick;
    slot.queue.length = 0;
    const h = heroOf(world, player)!;
    h.controlled = true;
    world.events.push({ t: 'hero_mode', player, on: true });
    return { ok: true };
  }
  if (!m.on || m.exitAt >= 0) return reject('already');
  if (world.tick - m.lastToggleTick < cooldown) return reject('cooldown');
  m.lastToggleTick = world.tick;
  m.exitAt = world.tick + secondsToTicks(GLOBAL.heroExitDelay);
  return { ok: true };
}

/** Finishes pending exits (hero → AI control, anchored where it stands). */
export function updateHeroModes(world: World): void {
  for (const slot of world.heroes.slots) {
    const m = slot.mode;
    if (m.exitAt >= 0 && world.tick >= m.exitAt) {
      m.on = false;
      m.exitAt = -1;
      slot.queue.length = 0;
      const h = heroOf(world, slot.player);
      if (h) {
        h.controlled = false;
        h.ai.anchor = { x: h.pos.x, z: h.pos.z, layer: h.layer };
        h.ai.mode = 'hold';
        h.ai.path = null;
      }
      world.events.push({ t: 'hero_mode', player: slot.player, on: false });
    }
  }
}

/**
 * Queues a batch of inputs (TECH_PLAN §7.1): at most 6 per batch, only increasing seqs, at most
 * 12 waiting; the rest is dropped. Inputs only drive a player-controlled hero.
 */
export function queueHeroInputs(
  world: World,
  player: PlayerIdx,
  inputs: readonly HeroInput[],
): void {
  if (!Array.isArray(inputs)) return;
  const slot = world.heroes.slots[player];
  let n = 0;
  for (const inp of inputs) {
    if (n >= HERO.maxInputsPerBatch) break;
    if (typeof inp !== 'object' || inp === null || !Number.isInteger(inp.seq)) continue;
    if (inp.seq <= slot.lastQueued) continue;
    n++;
    slot.lastQueued = inp.seq;
    if (!slot.mode.on || !heroOf(world, player)) {
      // Not driving a hero: acknowledge so the client prediction does not pile up.
      slot.ack = inp.seq;
      continue;
    }
    if (slot.queue.length >= HERO.maxQueuedInputs) continue;
    slot.queue.push(inp);
  }
}

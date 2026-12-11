/**
 * Snapshot builder and binary codec for a `PlayerView` (TECH_PLAN §8.3): quantized entity
 * snaps, run-length fog deltas and the removed-id list. P9 wraps the bytes in the msgpackr
 * message envelope.
 */
import { ABILITY_IDS, type AbilityId } from '../balance/abilities';
import {
  BUILDING_TYPES,
  BUILT_STRUCTURE_TYPES,
  HERO_CLASSES,
  MAP_STRUCTURE_TYPES,
  UNIT_TYPES,
  type BuildingType,
  type HeroClass,
  type UnitType,
} from '../entityTypes';
import { ROUTE_IDS, type RouteId } from '../maps/types';
import type { EntityId, Layer, Phase, PlayerIdx, Side } from '../types';
import type { OwnHeroView, PlayerView, ViewEntity, ViewEntityType, ViewKind } from './view';

// ---------------------------------------------------------------- codes

export const SNAP_VERSION = 8;

const KINDS: readonly ViewKind[] = ['Unit', 'Hero', 'Structure', 'Projectile', 'AreaEffect'];
/** Type code tables per kind (hero class `archer` and unit `archer` share a name). */
const TYPE_TABLE: Record<ViewKind, readonly ViewEntityType[]> = {
  Unit: UNIT_TYPES,
  Hero: HERO_CLASSES,
  Structure: [
    ...BUILT_STRUCTURE_TYPES,
    ...MAP_STRUCTURE_TYPES,
    ...BUILDING_TYPES,
    'barricade',
    'pontoon',
  ],
  Projectile: ['arrow', 'bolt', 'stone', 'magic'],
  AreaEffect: ['fireRain', 'oil', 'arrowRain', 'meteor', 'charge'],
};
const PHASES: readonly Phase[] = [
  'LOBBY',
  'PREP',
  'COUNTDOWN',
  'BATTLE',
  'OVERTIME',
  'ROUND_END',
  'MATCH_END',
];
const NONE = 255;

const codeSide = (c: number): Side => (c === 0 ? 'ATT' : 'DEF');

export function typeCode(kind: ViewKind, type: ViewEntityType): number {
  const i = TYPE_TABLE[kind].indexOf(type);
  if (i < 0) throw new RangeError(`unknown ${kind} type ${type}`);
  return i;
}

export function typeFromCode(kind: ViewKind, code: number): ViewEntityType {
  const t = TYPE_TABLE[kind][code];
  if (t === undefined) throw new RangeError(`unknown ${kind} type code ${code}`);
  return t;
}

// ---------------------------------------------------------------- quantization

const clampInt = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, Math.round(v)));
const TAU = Math.PI * 2;

/** Positions in cm: x/z uint16 (0..655 m), y int16. */
export const qPos = (m: number): number => clampInt(m * 100, 0, 0xffff);
export const qY = (m: number): number => clampInt(m * 100, -0x8000, 0x7fff);
/** Yaw: uint8 steps of 2π/256. */
export const qYaw = (rad: number): number => {
  const r = ((rad % TAU) + TAU) % TAU;
  return Math.round((r / TAU) * 256) & 0xff;
};
export const dqYaw = (q: number): number => (q / 256) * TAU;
/** HP: uint16 whole points, rounded up so a living entity never shows 0. */
export const qHp = (hp: number): number => clampInt(Math.ceil(hp - 1e-9), 0, 0xffff);
/** Durations: uint16 deciseconds. */
export const qSec = (s: number): number => clampInt(s * 10, 0, 0xffff);
/** Pitch: int8 over ±π/2. */
export const qPitch = (rad: number): number => clampInt((rad / (Math.PI / 2)) * 127, -127, 127);
export const dqPitch = (q: number): number => (q / 127) * (Math.PI / 2);

// ---------------------------------------------------------------- snapshot model

export interface EntitySnap {
  id: number;
  kind: ViewKind;
  /** Per-kind type code (`typeCode`). */
  type: number;
  side: Side;
  layer: Layer;
  /** cm */
  x: number;
  z: number;
  y: number;
  yaw: number;
  hp: number;
  maxHp: number;
  state: number;
  flags: number;
  hero?: { vy: number; pitch: number; cooldowns: number[] };
  /** Construction progress 0..255 (construction sites only). */
  build?: number;
  /** Current order of an own unit: kind code, id (16 bit, wraps), queued orders, target id (0 = none). */
  ord?: { kind: number; id: number; queued: number; target: number };
}

export interface Snapshot {
  tick: number;
  phase: Phase;
  /** deciseconds */
  phaseTimeLeft: number;
  round: number;
  score: [number, number];
  you: PlayerIdx;
  sides: Record<PlayerIdx, Side>;
  gold: number;
  income: number;
  /** 0..255 */
  spentFraction: number;
  enemySpentQuarter: 0 | 1 | 2 | 3;
  ready: [boolean, boolean];
  heroPicks: { own: HeroClass | null; enemy: HeroClass | null };
  overtimeUsed: boolean;
  heroAck: number;
  /** deciseconds */
  waveCooldown: number;
  fogDim: number;
  /** `fogDelta` is relative to an all-hidden grid (first snapshot / reconnect). */
  fogFull: boolean;
  fogDelta: Uint8Array;
  removed: number[];
  entities: EntitySnap[];
  banners: { waveId: number; route: RouteId; x: number; z: number }[];
  tunnel: { x: number; z: number; open: boolean; exitWarning: boolean } | null;
  abilities: { loadout: AbilityId[]; readyIn: number[] } | null;
  /** The viewer's own hero (HUD); timers in deciseconds. */
  ownHero: OwnHeroSnap | null;
  /** ATT only: own active waves (wave list, redirect / cancel; TECH_PLAN §11.4). */
  waves: { id: number; route: RouteId; paused: boolean; unitIds: number[] }[];
  /** Own purchase queue, FIFO (v1.1 §3.3). */
  queue: { buildingId: number; unitType: UnitType; progress: number }[];
  /** Own finished building types (v1.1 §4). */
  tech: BuildingType[];
}

/** Quantized `PlayerView.ownHero` (TECH_PLAN §11.5 HUD). The input ack is `heroAck`. */
export interface OwnHeroSnap {
  id: number;
  heroClass: HeroClass;
  alive: boolean;
  heroMode: boolean;
  /** deciseconds */
  respawnIn: number;
  exitIn: number;
  toggleIn: number;
  deaths: number;
}

export function snapOwnHero(o: OwnHeroView): OwnHeroSnap {
  return {
    id: o.id,
    heroClass: o.heroClass,
    alive: o.alive,
    heroMode: o.heroMode,
    respawnIn: qSec(o.respawnIn),
    exitIn: qSec(o.exitIn),
    toggleIn: qSec(o.toggleIn),
    deaths: clampInt(o.deaths, 0, 255),
  };
}

/** Back to the view form (seconds); `ack` comes from the snapshot's `heroAck`. */
export function unsnapOwnHero(s: OwnHeroSnap, ack: number): OwnHeroView {
  return {
    id: s.id as EntityId,
    heroClass: s.heroClass,
    alive: s.alive,
    respawnIn: s.respawnIn / 10,
    heroMode: s.heroMode,
    exitIn: s.exitIn / 10,
    toggleIn: s.toggleIn / 10,
    deaths: s.deaths,
    ack,
  };
}

export function snapEntity(e: ViewEntity): EntitySnap {
  const s: EntitySnap = {
    id: e.id,
    kind: e.kind,
    type: typeCode(e.kind, e.type),
    side: e.side,
    layer: e.layer,
    x: qPos(e.x),
    z: qPos(e.z),
    y: qY(e.y),
    yaw: qYaw(e.yaw),
    hp: qHp(e.hp),
    maxHp: qHp(e.maxHp),
    state: e.state & 0xff,
    flags: e.flags & 0xff,
  };
  if (e.hero) {
    s.hero = {
      vy: qY(e.hero.vy),
      pitch: qPitch(e.hero.pitch),
      cooldowns: e.hero.abilityCooldowns.map(qSec),
    };
  }
  if (e.build !== undefined) s.build = clampInt(e.build * 255, 0, 255);
  if (e.ord)
    s.ord = {
      kind: e.ord.kind & 0xff,
      id: e.ord.id & 0xffff,
      queued: e.ord.queued & 0xff,
      target: e.ord.target >>> 0,
    };
  return s;
}

/** Dequantizes a snap back to world units (client side). */
export function unsnapEntity(s: EntitySnap): ViewEntity {
  const e: ViewEntity = {
    id: s.id as EntityId,
    kind: s.kind,
    type: typeFromCode(s.kind, s.type),
    side: s.side,
    x: s.x / 100,
    y: s.y / 100,
    z: s.z / 100,
    yaw: dqYaw(s.yaw),
    hp: s.hp,
    maxHp: s.maxHp,
    layer: s.layer,
    state: s.state,
    flags: s.flags,
  };
  if (s.hero) {
    e.hero = {
      vy: s.hero.vy / 100,
      pitch: dqPitch(s.hero.pitch),
      abilityCooldowns: s.hero.cooldowns.map((c) => c / 10),
    };
  }
  if (s.build !== undefined) e.build = s.build / 255;
  if (s.ord) e.ord = { kind: s.ord.kind, id: s.ord.id, queued: s.ord.queued, target: s.ord.target };
  return e;
}

// ---------------------------------------------------------------- fog RLE

/**
 * Run-length fog delta: varint pairs `(unchanged run, changed run)` over the cells in row
 * order; changed cells flip. A full grid is the delta against an all-hidden grid.
 */
export function encodeFogDelta(prev: Uint8Array | null, next: Uint8Array): Uint8Array {
  const w = new Writer(64);
  let i = 0;
  const n = next.length;
  const changed = (k: number): boolean => (prev ? prev[k]! : 0) !== next[k];
  while (i < n) {
    let skip = 0;
    while (i < n && !changed(i)) {
      skip++;
      i++;
    }
    if (i >= n) break;
    let run = 0;
    while (i < n && changed(i)) {
      run++;
      i++;
    }
    w.varint(skip);
    w.varint(run);
  }
  return w.bytes();
}

/** Applies a fog delta in place. */
export function applyFogDelta(grid: Uint8Array, delta: Uint8Array): void {
  const r = new Reader(delta);
  let i = 0;
  while (r.more()) {
    i += r.varint();
    const run = r.varint();
    for (let k = 0; k < run && i < grid.length; k++, i++) grid[i] = grid[i] ? 0 : 1;
  }
}

// ---------------------------------------------------------------- builder

/** Per-player snapshot builder: tracks the last fog and entity ids sent to that player. */
export class SnapshotBuilder {
  private prevFog: Uint8Array | null = null;
  private prevIds = new Set<number>();

  /** Next snapshot sends the full fog grid and no removed list (welcome, reconnect). */
  reset(): void {
    this.prevFog = null;
    this.prevIds = new Set();
  }

  build(view: PlayerView, heroAck = view.ownHero?.ack ?? 0): Snapshot {
    const fogFull = this.prevFog === null || this.prevFog.length !== view.fog.length;
    const fogDelta = encodeFogDelta(fogFull ? null : this.prevFog, view.fog);
    this.prevFog = view.fog.slice();
    const ids = new Set<number>();
    for (const e of view.entities) ids.add(e.id);
    const removed: number[] = [];
    for (const id of this.prevIds) if (!ids.has(id)) removed.push(id);
    this.prevIds = ids;
    return {
      tick: view.tick,
      phase: view.phase,
      phaseTimeLeft: qSec(view.phaseTimeLeft),
      round: view.round,
      score: [view.score[0], view.score[1]],
      you: view.you,
      sides: { 0: view.sides[0], 1: view.sides[1] },
      gold: Math.max(0, Math.floor(view.gold)),
      income: Math.max(0, Math.round(view.income)),
      spentFraction: clampInt(view.spentFraction * 255, 0, 255),
      enemySpentQuarter: view.enemySpentQuarter,
      ready: [view.ready[0], view.ready[1]],
      heroPicks: { ...view.heroPicks },
      overtimeUsed: view.overtimeUsed,
      heroAck,
      waveCooldown: qSec(view.waveCooldown),
      fogDim: view.fogDim,
      fogFull,
      fogDelta,
      removed,
      entities: view.entities.map(snapEntity),
      banners: view.banners.map((b) => ({
        waveId: b.waveId,
        route: b.route,
        x: qPos(b.x),
        z: qPos(b.z),
      })),
      tunnel: view.tunnel
        ? {
            x: qPos(view.tunnel.head.x),
            z: qPos(view.tunnel.head.z),
            open: view.tunnel.open,
            exitWarning: view.tunnel.exitWarning,
          }
        : null,
      abilities: view.abilities
        ? {
            loadout: view.abilities.loadout.slice(),
            readyIn: view.abilities.loadout.map((a) => qSec(view.abilities!.readyIn[a])),
          }
        : null,
      ownHero: view.ownHero ? snapOwnHero(view.ownHero) : null,
      waves: view.waves.map((w) => ({
        id: w.id,
        route: w.route,
        paused: w.paused,
        unitIds: w.unitIds.slice(),
      })),
      queue: view.queue.map((q) => ({
        buildingId: q.buildingId,
        unitType: q.unitType,
        progress: Math.round(q.progress * 255) / 255,
      })),
      tech: view.tech.slice(),
    };
  }
}

// ---------------------------------------------------------------- binary codec

class Writer {
  private buf: Uint8Array;
  private dv: DataView;
  n = 0;
  constructor(cap: number) {
    this.buf = new Uint8Array(cap);
    this.dv = new DataView(this.buf.buffer);
  }
  private need(k: number): void {
    if (this.n + k <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.n + k) cap *= 2;
    const nb = new Uint8Array(cap);
    nb.set(this.buf.subarray(0, this.n));
    this.buf = nb;
    this.dv = new DataView(nb.buffer);
  }
  u8(v: number): void {
    this.need(1);
    this.buf[this.n++] = v & 0xff;
  }
  i8(v: number): void {
    this.need(1);
    this.dv.setInt8(this.n++, v);
  }
  u16(v: number): void {
    this.need(2);
    this.dv.setUint16(this.n, v, true);
    this.n += 2;
  }
  i16(v: number): void {
    this.need(2);
    this.dv.setInt16(this.n, v, true);
    this.n += 2;
  }
  u32(v: number): void {
    this.need(4);
    this.dv.setUint32(this.n, v >>> 0, true);
    this.n += 4;
  }
  varint(v: number): void {
    let x = v >>> 0;
    while (x >= 0x80) {
      this.u8((x & 0x7f) | 0x80);
      x >>>= 7;
    }
    this.u8(x);
  }
  raw(b: Uint8Array): void {
    this.need(b.length);
    this.buf.set(b, this.n);
    this.n += b.length;
  }
  bytes(): Uint8Array {
    return this.buf.slice(0, this.n);
  }
}

class Reader {
  private readonly dv: DataView;
  i = 0;
  constructor(private readonly buf: Uint8Array) {
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  more(): boolean {
    return this.i < this.buf.length;
  }
  private check(k: number): void {
    if (this.i + k > this.buf.length) throw new RangeError('snapshot truncated');
  }
  u8(): number {
    this.check(1);
    return this.buf[this.i++]!;
  }
  i8(): number {
    this.check(1);
    return this.dv.getInt8(this.i++);
  }
  u16(): number {
    this.check(2);
    const v = this.dv.getUint16(this.i, true);
    this.i += 2;
    return v;
  }
  i16(): number {
    this.check(2);
    const v = this.dv.getInt16(this.i, true);
    this.i += 2;
    return v;
  }
  u32(): number {
    this.check(4);
    const v = this.dv.getUint32(this.i, true);
    this.i += 4;
    return v;
  }
  varint(): number {
    let v = 0;
    let shift = 0;
    for (;;) {
      const b = this.u8();
      v += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return v;
      shift += 7;
      if (shift > 35) throw new RangeError('bad varint');
    }
  }
  raw(k: number): Uint8Array {
    this.check(k);
    const out = this.buf.slice(this.i, this.i + k);
    this.i += k;
    return out;
  }
}

const heroCode = (h: HeroClass | null): number => (h ? HERO_CLASSES.indexOf(h) : NONE);
const codeHero = (c: number): HeroClass | null => (c === NONE ? null : HERO_CLASSES[c]!);

const HeaderFlag = {
  FOG_FULL: 1,
  OVERTIME_USED: 2,
  READY0: 4,
  READY1: 8,
  P0_DEF: 16,
  YOU_P1: 32,
  HAS_TUNNEL: 64,
  HAS_ABILITIES: 128,
} as const;

/** Bits 3..5 hold the kind; bit 6 marks a construction site (progress byte follows). */
const EntFlag = { DEF: 1, LAYER1: 2, HERO: 4, BUILD: 64, ORDER: 128 } as const;

export function encodeSnapshot(s: Snapshot): Uint8Array {
  const w = new Writer(1024 + s.entities.length * 20 + s.fogDelta.length);
  w.u8(SNAP_VERSION);
  w.u32(s.tick);
  w.u8(PHASES.indexOf(s.phase));
  w.u16(s.phaseTimeLeft);
  w.u8(s.round);
  w.u8(s.score[0]);
  w.u8(s.score[1]);
  let hf = 0;
  if (s.fogFull) hf |= HeaderFlag.FOG_FULL;
  if (s.overtimeUsed) hf |= HeaderFlag.OVERTIME_USED;
  if (s.ready[0]) hf |= HeaderFlag.READY0;
  if (s.ready[1]) hf |= HeaderFlag.READY1;
  if (s.sides[0] === 'DEF') hf |= HeaderFlag.P0_DEF;
  if (s.you === 1) hf |= HeaderFlag.YOU_P1;
  if (s.tunnel) hf |= HeaderFlag.HAS_TUNNEL;
  if (s.abilities) hf |= HeaderFlag.HAS_ABILITIES;
  w.u8(hf);
  w.u32(s.gold);
  w.u16(s.income);
  w.u8(s.spentFraction);
  w.u8(s.enemySpentQuarter);
  w.u8(heroCode(s.heroPicks.own));
  w.u8(heroCode(s.heroPicks.enemy));
  w.u32(s.heroAck);
  w.u16(s.waveCooldown);
  w.u16(s.fogDim);
  w.varint(s.fogDelta.length);
  w.raw(s.fogDelta);
  w.varint(s.removed.length);
  for (const id of s.removed) w.u32(id);
  w.varint(s.entities.length);
  for (const e of s.entities) {
    w.u32(e.id);
    let ef = KINDS.indexOf(e.kind) << 3;
    if (e.side === 'DEF') ef |= EntFlag.DEF;
    if (e.layer === 1) ef |= EntFlag.LAYER1;
    if (e.hero) ef |= EntFlag.HERO;
    if (e.build !== undefined) ef |= EntFlag.BUILD;
    if (e.ord) ef |= EntFlag.ORDER;
    w.u8(ef);
    w.u8(e.type);
    w.u16(e.x);
    w.u16(e.z);
    w.i16(e.y);
    w.u8(e.yaw);
    w.u16(e.hp);
    w.u16(e.maxHp);
    w.u8(e.state);
    w.u8(e.flags);
    if (e.hero) {
      w.i16(e.hero.vy);
      w.i8(e.hero.pitch);
      w.u8(e.hero.cooldowns.length);
      for (const c of e.hero.cooldowns) w.u16(c);
    }
    if (e.build !== undefined) w.u8(e.build);
    if (e.ord) {
      w.u8(e.ord.kind);
      w.u16(e.ord.id);
      w.u8(e.ord.queued);
      w.u32(e.ord.target);
    }
  }
  w.varint(s.banners.length);
  for (const b of s.banners) {
    w.u32(b.waveId);
    w.u8(ROUTE_IDS.indexOf(b.route));
    w.u16(b.x);
    w.u16(b.z);
  }
  if (s.tunnel) {
    w.u16(s.tunnel.x);
    w.u16(s.tunnel.z);
    w.u8((s.tunnel.open ? 1 : 0) | (s.tunnel.exitWarning ? 2 : 0));
  }
  if (s.abilities) {
    w.u8(s.abilities.loadout.length);
    s.abilities.loadout.forEach((a, i) => {
      w.u8(ABILITY_IDS.indexOf(a));
      w.u16(s.abilities!.readyIn[i]!);
    });
  }
  const oh = s.ownHero;
  if (!oh) w.u8(0);
  else {
    w.u8(1 | (oh.alive ? 2 : 0) | (oh.heroMode ? 4 : 0));
    w.u32(oh.id);
    w.u8(heroCode(oh.heroClass));
    w.u16(oh.respawnIn);
    w.u16(oh.exitIn);
    w.u16(oh.toggleIn);
    w.u8(oh.deaths);
  }
  w.varint(s.waves.length);
  for (const wv of s.waves) {
    w.u32(wv.id);
    w.u8(ROUTE_IDS.indexOf(wv.route) | (wv.paused ? 0x80 : 0));
    w.varint(wv.unitIds.length);
    for (const id of wv.unitIds) w.u32(id);
  }
  w.varint(s.queue.length);
  for (const q of s.queue) {
    w.u32(q.buildingId);
    w.u8(UNIT_TYPES.indexOf(q.unitType));
    w.u8(Math.round(q.progress * 255));
  }
  let tech = 0;
  for (const t of s.tech) tech |= 1 << BUILDING_TYPES.indexOf(t);
  w.u32(tech);
  return w.bytes();
}

export function decodeSnapshot(buf: Uint8Array): Snapshot {
  const r = new Reader(buf);
  const ver = r.u8();
  if (ver !== SNAP_VERSION) throw new RangeError(`snapshot version ${ver}`);
  const tick = r.u32();
  const phase = PHASES[r.u8()];
  if (!phase) throw new RangeError('bad phase');
  const phaseTimeLeft = r.u16();
  const round = r.u8();
  const score: [number, number] = [r.u8(), r.u8()];
  const hf = r.u8();
  const gold = r.u32();
  const income = r.u16();
  const spentFraction = r.u8();
  const enemySpentQuarter = (r.u8() & 3) as 0 | 1 | 2 | 3;
  const own = codeHero(r.u8());
  const enemy = codeHero(r.u8());
  const heroAck = r.u32();
  const waveCooldown = r.u16();
  const fogDim = r.u16();
  const fogDelta = r.raw(r.varint());
  const removed: number[] = [];
  for (let k = r.varint(); k > 0; k--) removed.push(r.u32());
  const entities: EntitySnap[] = [];
  for (let k = r.varint(); k > 0; k--) {
    const id = r.u32();
    const ef = r.u8();
    const kind = KINDS[(ef >> 3) & 7];
    if (!kind) throw new RangeError('bad entity kind');
    const e: EntitySnap = {
      id,
      kind,
      type: r.u8(),
      side: codeSide(ef & EntFlag.DEF),
      layer: ef & EntFlag.LAYER1 ? 1 : 0,
      x: r.u16(),
      z: r.u16(),
      y: r.i16(),
      yaw: r.u8(),
      hp: r.u16(),
      maxHp: r.u16(),
      state: r.u8(),
      flags: r.u8(),
    };
    if (ef & EntFlag.HERO) {
      const vy = r.i16();
      const pitch = r.i8();
      const cooldowns: number[] = [];
      for (let c = r.u8(); c > 0; c--) cooldowns.push(r.u16());
      e.hero = { vy, pitch, cooldowns };
    }
    if (ef & EntFlag.BUILD) e.build = r.u8();
    if (ef & EntFlag.ORDER) e.ord = { kind: r.u8(), id: r.u16(), queued: r.u8(), target: r.u32() };
    entities.push(e);
  }
  const banners: Snapshot['banners'] = [];
  for (let k = r.varint(); k > 0; k--) {
    const waveId = r.u32();
    const route = ROUTE_IDS[r.u8()];
    if (!route) throw new RangeError('bad route');
    banners.push({ waveId, route, x: r.u16(), z: r.u16() });
  }
  let tunnel: Snapshot['tunnel'] = null;
  if (hf & HeaderFlag.HAS_TUNNEL) {
    const x = r.u16();
    const z = r.u16();
    const b = r.u8();
    tunnel = { x, z, open: (b & 1) !== 0, exitWarning: (b & 2) !== 0 };
  }
  let abilities: Snapshot['abilities'] = null;
  if (hf & HeaderFlag.HAS_ABILITIES) {
    const loadout: AbilityId[] = [];
    const readyIn: number[] = [];
    for (let k = r.u8(); k > 0; k--) {
      const a = ABILITY_IDS[r.u8()];
      if (!a) throw new RangeError('bad ability');
      loadout.push(a);
      readyIn.push(r.u16());
    }
    abilities = { loadout, readyIn };
  }
  let ownHero: OwnHeroSnap | null = null;
  const ohf = r.u8();
  if (ohf & 1) {
    const id = r.u32();
    const heroClass = codeHero(r.u8());
    if (!heroClass) throw new RangeError('bad hero class');
    ownHero = {
      id,
      heroClass,
      alive: (ohf & 2) !== 0,
      heroMode: (ohf & 4) !== 0,
      respawnIn: r.u16(),
      exitIn: r.u16(),
      toggleIn: r.u16(),
      deaths: r.u8(),
    };
  }
  const waves: Snapshot['waves'] = [];
  for (let k = r.varint(); k > 0; k--) {
    const id = r.u32();
    const rb = r.u8();
    const route = ROUTE_IDS[rb & 0x7f];
    if (!route) throw new RangeError('bad route');
    const unitIds: number[] = [];
    for (let n = r.varint(); n > 0; n--) unitIds.push(r.u32());
    waves.push({ id, route, paused: (rb & 0x80) !== 0, unitIds });
  }
  const queue: Snapshot['queue'] = [];
  for (let k = r.varint(); k > 0; k--) {
    const buildingId = r.u32();
    const unitType = UNIT_TYPES[r.u8()];
    if (!unitType) throw new RangeError('bad unit type');
    queue.push({ buildingId, unitType, progress: r.u8() / 255 });
  }
  const techBits = r.u32();
  const tech = BUILDING_TYPES.filter((_t, i) => (techBits & (1 << i)) !== 0);
  return {
    tick,
    phase,
    phaseTimeLeft,
    round,
    score,
    you: hf & HeaderFlag.YOU_P1 ? 1 : 0,
    sides: hf & HeaderFlag.P0_DEF ? { 0: 'DEF', 1: 'ATT' } : { 0: 'ATT', 1: 'DEF' },
    gold,
    income,
    spentFraction,
    enemySpentQuarter,
    ready: [(hf & HeaderFlag.READY0) !== 0, (hf & HeaderFlag.READY1) !== 0],
    heroPicks: { own, enemy },
    overtimeUsed: (hf & HeaderFlag.OVERTIME_USED) !== 0,
    heroAck,
    waveCooldown,
    fogDim,
    fogFull: (hf & HeaderFlag.FOG_FULL) !== 0,
    fogDelta,
    removed,
    entities,
    banners,
    tunnel,
    abilities,
    ownHero,
    waves,
    queue,
    tech,
  };
}

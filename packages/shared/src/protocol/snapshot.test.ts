import { describe, expect, it } from 'vitest';
import { createRng } from '../rng';
import type { EntityId } from '../types';
import {
  SNAP_VERSION,
  SnapshotBuilder,
  applyFogDelta,
  decodeSnapshot,
  encodeFogDelta,
  encodeSnapshot,
  unsnapEntity,
  unsnapOwnHero,
} from './snapshot';
import type { PlayerView, ViewEntity } from './view';

const DIM = 128;

function view(entities: ViewEntity[], fog: Uint8Array, tick = 100): PlayerView {
  return {
    tick,
    phase: 'BATTLE',
    phaseTimeLeft: 123.45,
    round: 3,
    score: [1, 1],
    you: 1,
    side: 'ATT',
    sides: { 0: 'DEF', 1: 'ATT' },
    gold: 734,
    income: 10,
    spentFraction: 0.42,
    enemySpentQuarter: 2,
    ready: [true, false],
    heroPicks: { own: 'thief', enemy: 'mage' },
    ownHero: null,
    overtimeUsed: false,
    entities,
    fog,
    fogDim: DIM,
    banners: [{ waveId: 7, route: 'R2', x: 64.25, z: 200.5 }],
    tunnel: { head: { x: 120.5, z: 180 }, open: false, exitWarning: false },
    waves: [],
    templates: [],
    abilities: {
      loadout: ['fireRain', 'summonTroll'],
      readyIn: { fireRain: 12.3, freezeWall: 0, summonTroll: 0 },
    },
    waveCooldown: 4.5,
    queue: [],
    tech: ['warCamp'],
  };
}

function entities(n: number, seed = 1): ViewEntity[] {
  const r = createRng(seed);
  const out: ViewEntity[] = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 10 === 0 ? 'Structure' : i % 17 === 0 ? 'Projectile' : 'Unit';
    out.push({
      id: (1000 + i) as EntityId,
      kind,
      type: kind === 'Structure' ? 'arrowTower' : kind === 'Projectile' ? 'arrow' : 'swordsman',
      side: i % 2 ? 'ATT' : 'DEF',
      x: r.range(0, 256),
      y: r.range(0, 8),
      z: r.range(0, 256),
      yaw: r.range(-Math.PI, Math.PI),
      hp: r.range(1, 600),
      maxHp: 600,
      layer: i % 7 === 0 ? 1 : 0,
      state: i % 5,
      flags: i % 3,
    });
  }
  out.push({
    id: 5000 as EntityId,
    kind: 'Hero',
    type: 'archer',
    side: 'ATT',
    x: 10,
    y: 1.5,
    z: 20,
    yaw: 1,
    hp: 300,
    maxHp: 300,
    layer: 0,
    state: 0,
    flags: 0,
    hero: { vy: -2.5, pitch: 0.3, abilityCooldowns: [0, 3.2, 41] },
  });
  return out;
}

/** A fog grid with a few round vision blobs. */
function fogGrid(seed: number): Uint8Array {
  const g = new Uint8Array(DIM * DIM);
  const r = createRng(seed);
  for (let b = 0; b < 25; b++) {
    const cx = r.range(0, DIM);
    const cz = r.range(0, DIM);
    const rad = r.range(4, 12);
    for (let z = 0; z < DIM; z++)
      for (let x = 0; x < DIM; x++) if (Math.hypot(x - cx, z - cz) <= rad) g[z * DIM + x] = 1;
  }
  return g;
}

describe('snapshot codec (TECH_PLAN §8.3)', () => {
  it('encode → decode roundtrip is exact; dequantized values are close to the view', () => {
    const b = new SnapshotBuilder();
    const ents = entities(50);
    const snap = b.build(view(ents, fogGrid(1)), 4242);
    const back = decodeSnapshot(encodeSnapshot(snap));
    expect(back).toEqual(snap);
    for (let i = 0; i < ents.length; i++) {
      const a = ents[i]!;
      const e = unsnapEntity(back.entities[i]!);
      expect(e.id).toBe(a.id);
      expect(e.kind).toBe(a.kind);
      expect(e.type).toBe(a.type);
      expect(Math.abs(e.x - a.x)).toBeLessThanOrEqual(0.005);
      expect(Math.abs(e.z - a.z)).toBeLessThanOrEqual(0.005);
      const dyaw = Math.abs(Math.atan2(Math.sin(e.yaw - a.yaw), Math.cos(e.yaw - a.yaw)));
      expect(dyaw).toBeLessThanOrEqual(Math.PI / 256 + 1e-9);
      expect(e.hp).toBe(Math.ceil(a.hp));
    }
    const hero = unsnapEntity(back.entities.at(-1)!);
    expect(hero.type).toBe('archer');
    expect(hero.kind).toBe('Hero');
    expect(hero.hero!.abilityCooldowns).toEqual([0, 3.2, 41]);
    expect(back.heroAck).toBe(4242);
    expect(back.heroPicks).toEqual({ own: 'thief', enemy: 'mage' });
    expect(back.sides).toEqual({ 0: 'DEF', 1: 'ATT' });
  });

  it('carries the own hero (HUD: id, class, alive, hero mode, respawn / exit / toggle timers)', () => {
    const b = new SnapshotBuilder();
    const v = view([], fogGrid(1));
    expect(decodeSnapshot(encodeSnapshot(b.build(v))).ownHero).toBeNull();
    v.ownHero = {
      id: 77 as EntityId,
      heroClass: 'mage',
      alive: false,
      respawnIn: 13.95,
      heroMode: false,
      exitIn: 0,
      toggleIn: 1.25,
      deaths: 2,
      ack: 991,
    };
    const snap = b.build(v);
    const back = decodeSnapshot(encodeSnapshot(snap));
    expect(back).toEqual(snap);
    expect(back.heroAck).toBe(991);
    expect(unsnapOwnHero(back.ownHero!, back.heroAck)).toEqual({
      ...v.ownHero,
      respawnIn: 14,
      toggleIn: 1.3,
    });
    v.ownHero = {
      ...v.ownHero,
      id: 80 as EntityId,
      alive: true,
      respawnIn: 0,
      heroMode: true,
      exitIn: 0.75,
    };
    const live = decodeSnapshot(encodeSnapshot(b.build(v))).ownHero!;
    expect(live).toMatchObject({ id: 80, alive: true, heroMode: true, exitIn: 8, respawnIn: 0 });
  });

  it('carries the own wave list (id, route, paused, unit ids)', () => {
    const b = new SnapshotBuilder();
    const v = view([], fogGrid(1));
    v.waves = [
      { id: 3, route: 'R2', unitIds: [10, 11, 300000] as EntityId[], paused: true },
      { id: 4, route: 'R3', unitIds: [] as EntityId[], paused: false },
    ];
    const snap = b.build(v);
    const back = decodeSnapshot(encodeSnapshot(snap));
    expect(back.waves).toEqual([
      { id: 3, route: 'R2', paused: true, unitIds: [10, 11, 300000] },
      { id: 4, route: 'R3', paused: false, unitIds: [] },
    ]);
  });

  it('C2-5: carries queue, tech state, construction progress and the new types (v4)', () => {
    const b = new SnapshotBuilder();
    const site: ViewEntity = {
      id: 77 as EntityId,
      kind: 'Structure',
      type: 'siegeWorkshop',
      side: 'ATT',
      x: 230,
      y: 0,
      z: 120,
      yaw: 0,
      hp: 700,
      maxHp: 1400,
      layer: 0,
      state: 0,
      flags: 0,
      build: 0.5,
    };
    const bar: ViewEntity = { ...site, id: 78 as EntityId, type: 'barricade', side: 'DEF' };
    delete bar.build;
    const v = view([site, bar], fogGrid(1));
    v.queue = [
      { buildingId: 77 as EntityId, unitType: 'ram', progress: 0.2 },
      { buildingId: 0, unitType: 'swordsman', progress: 0 },
      { buildingId: 400000 as EntityId, unitType: 'priest', progress: 1 },
    ];
    v.tech = ['warCamp', 'armory', 'siegeWorkshop', 'listeningStation'];
    const bytes = encodeSnapshot(b.build(v));
    expect(bytes[0]).toBe(SNAP_VERSION);
    expect(SNAP_VERSION).toBe(7);
    const back = decodeSnapshot(bytes);
    expect(back.queue).toEqual(v.queue);
    expect(back.tech).toEqual(v.tech);
    const [s2, b2] = back.entities.map(unsnapEntity);
    expect(s2).toMatchObject({ type: 'siegeWorkshop', side: 'ATT' });
    expect(s2!.build).toBeCloseTo(0.5, 2);
    expect(b2).toMatchObject({ type: 'barricade', side: 'DEF' });
    expect(b2!.build).toBeUndefined();
    // Empty queue / no tech.
    v.queue = [];
    v.tech = [];
    const e = decodeSnapshot(encodeSnapshot(b.build(v)));
    expect(e.queue).toEqual([]);
    expect(e.tech).toEqual([]);
  });

  it('K8: the own-unit order carries its target id through the codec', () => {
    const b = new SnapshotBuilder();
    const [u] = entities(1, 3);
    const e: ViewEntity = {
      ...u!,
      kind: 'Unit',
      type: 'swordsman',
      ord: { kind: 3, id: 65535, queued: 2, target: 4_000_001 },
    };
    const back = decodeSnapshot(encodeSnapshot(b.build(view([e], fogGrid(1)))));
    expect(unsnapEntity(back.entities[0]!).ord).toEqual({
      kind: 3,
      id: 65535,
      queued: 2,
      target: 4_000_001,
    });
  });

  it('a 200-entity snapshot with a fog delta is ≤ 10 KB', () => {
    const b = new SnapshotBuilder();
    b.build(view(entities(200, 2), fogGrid(3)));
    const snap = b.build(view(entities(200, 2), fogGrid(4), 101));
    const bytes = encodeSnapshot(snap);
    expect(snap.entities).toHaveLength(201);
    expect(snap.fogFull).toBe(false);
    expect(bytes.length).toBeLessThanOrEqual(10 * 1024);
    // Even the first snapshot with a full fog grid fits.
    const full = new SnapshotBuilder().build(view(entities(200, 2), fogGrid(3)));
    expect(encodeSnapshot(full).length).toBeLessThanOrEqual(10 * 1024);
  });

  it('fog deltas: full first, then only changes; the client grid stays in sync', () => {
    const b = new SnapshotBuilder();
    const client = new Uint8Array(DIM * DIM);
    for (let k = 0; k < 4; k++) {
      const fog = fogGrid(10 + k);
      const snap = decodeSnapshot(encodeSnapshot(b.build(view([], fog))));
      expect(snap.fogFull).toBe(k === 0);
      applyFogDelta(client, snap.fogDelta);
      expect(client).toEqual(fog);
    }
    const same = b.build(view([], fogGrid(13)));
    expect(same.fogDelta.length).toBe(0);
    expect(encodeFogDelta(null, new Uint8Array(DIM * DIM)).length).toBe(0);
  });

  it('removed lists ids that left the view; reset sends everything again', () => {
    const b = new SnapshotBuilder();
    const ents = entities(5);
    b.build(view(ents, fogGrid(1)));
    const s2 = b.build(view(ents.slice(2), fogGrid(1)));
    expect(s2.removed.sort()).toEqual([ents[0]!.id, ents[1]!.id].sort());
    b.reset();
    const s3 = b.build(view(ents.slice(2), fogGrid(1)));
    expect(s3.removed).toEqual([]);
    expect(s3.fogFull).toBe(true);
  });

  it('rejects truncated buffers', () => {
    const bytes = encodeSnapshot(new SnapshotBuilder().build(view(entities(3), fogGrid(1))));
    expect(() => decodeSnapshot(bytes.subarray(0, bytes.length - 3))).toThrow();
  });
});

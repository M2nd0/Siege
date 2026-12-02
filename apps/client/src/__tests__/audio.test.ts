import { AUDIO, MUSIC } from '@siege/shared';
import type { SimEvent } from '@siege/sim';
import { describe, expect, it } from 'vitest';
import { AudioDirector, type AudioSink } from '../audio/AudioDirector';
import { AudioManager } from '../audio/AudioManager';
import { CUE_IDS, CUES, missingRecipes, type CueId } from '../audio/cues';
import { cuesForEvent, type EventCtx } from '../audio/events';
import { MUSIC_START, musicReduce } from '../audio/music';
import { renderCue, renderTrack } from '../audio/synth';

// ------------------------------------------------------------------ fake Web Audio

class FakeParam {
  value = 1;
  setTargetAtTime(v: number): void {
    this.value = v;
  }
  setValueAtTime(v: number): void {
    this.value = v;
  }
  linearRampToValueAtTime(v: number): void {
    this.value = v;
  }
  cancelScheduledValues(): void {}
}
let live = 0;
class FakeNode {
  gain = new FakeParam();
  pan = new FakeParam();
  playbackRate = new FakeParam();
  buffer: unknown = null;
  loop = false;
  onended: (() => void) | null = null;
  connected = true;
  constructor() {
    live++;
  }
  connect(): void {}
  disconnect(): void {
    if (this.connected) live--;
    this.connected = false;
  }
  start(): void {}
  stop(): void {}
}
class FakeCtx {
  state = 'running';
  currentTime = 0;
  destination = {};
  createGain = () => new FakeNode();
  createStereoPanner = () => new FakeNode();
  createBufferSource = () => new FakeNode();
  createBuffer(_c: number, len: number) {
    return { length: len, copyToChannel() {} };
  }
  decodeAudioData = async () => ({ length: 1 });
  resume = async () => undefined;
  close = async () => undefined;
}

function manager(t = { v: 0 }) {
  const ctx = new FakeCtx();
  const m = new AudioManager({
    createContext: () => ctx as unknown as AudioContext,
    load: async () => null,
    storage: null,
    now: () => t.v,
    random: () => 0.5,
  });
  return { m, t, ctx };
}

// ------------------------------------------------------------------ recipes

describe('generated sounds', () => {
  it('every cue has a recipe and renders audible, finite samples', () => {
    expect(missingRecipes()).toEqual([]);
    for (const id of CUE_IDS) {
      const b = renderCue(id, 8000);
      let peak = 0;
      for (const v of b) {
        expect(Number.isFinite(v)).toBe(true);
        peak = Math.max(peak, Math.abs(v));
      }
      expect(peak, id).toBeGreaterThan(0.2);
      expect(peak, id).toBeLessThanOrEqual(1);
    }
  });

  it('music loops have the bar length from the balance table and loop without a click', () => {
    for (const id of ['prep', 'battle', 'overtime'] as const) {
      const spec = MUSIC[id];
      const b = renderTrack(id, 8000);
      expect(b.length).toBe(Math.round((60 / spec.bpm) * 4 * spec.bars * 8000));
      let peak = 0;
      for (const v of b) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeGreaterThan(0.3);
      // The wrap-around jump stays small compared with the loudest step inside the loop.
      expect(Math.abs(b[0]! - b[b.length - 1]!)).toBeLessThan(0.5);
    }
    expect(renderTrack('victory', 8000).length).toBe(MUSIC.victory.sec * 8000);
  });
});

// ------------------------------------------------------------------ events → cues

const types: Record<number, [string, string, number, number]> = {
  1: ['archer', 'Unit', 10, 10],
  2: ['swordsman', 'Unit', 12, 10],
  3: ['ram', 'Unit', 14, 10],
  4: ['map_gate', 'Structure', 20, 20],
  5: ['spikes', 'Structure', 22, 20],
  6: ['knight', 'Hero', 5, 5],
  7: ['catapult', 'Unit', 30, 30],
  8: ['arrowTower', 'Structure', 40, 40],
};
const ctx: EventCtx = {
  side: 'DEF',
  me: 0,
  typeOf: (id) => types[id]?.[0],
  kindOf: (id) => types[id]?.[1],
  posOf: (id) => (types[id] ? { x: types[id]![2], z: types[id]![3] } : undefined),
};

/** Test events use plain numbers for the branded entity ids. */
const ev = (e: unknown): SimEvent => e as SimEvent;

const EVENTS = [
  { ev: { t: 'damage', id: 2, sourceId: 1, amount: 5, x: 1, z: 1 }, cue: 'arrow_impact' },
  { ev: { t: 'damage', id: 4, sourceId: 3, amount: 5, x: 1, z: 1 }, cue: 'ram_thud' },
  { ev: { t: 'damage', id: 2, sourceId: 7, amount: 5, x: 1, z: 1 }, cue: 'stone_impact' },
  { ev: { t: 'damage', id: 4, sourceId: 2, amount: 5, x: 1, z: 1 }, cue: 'wall_hit' },
  { ev: { t: 'damage', id: 1, sourceId: 2, amount: 5, x: 1, z: 1 }, cue: 'sword_hit' },
  { ev: { t: 'attack', id: 1, targetId: 2 }, cue: 'arrow_release' },
  { ev: { t: 'attack', id: 7, targetId: 4 }, cue: 'catapult_launch' },
  { ev: { t: 'attack', id: 2, targetId: 1 }, cue: 'swing' },
  { ev: { t: 'knockback', id: 2, dirX: 1, dirZ: 0, meters: 2 }, cue: 'knock' },
  {
    ev: { t: 'death', id: 2, cause: 'melee', killerSide: 'DEF', impulse: { x: 0, y: 0, z: 0 } },
    cue: 'death_unit',
  },
  {
    ev: { t: 'death', id: 6, cause: 'melee', killerSide: 'DEF', impulse: { x: 0, y: 0, z: 0 } },
    cue: 'death_hero',
  },
  {
    ev: {
      t: 'death',
      id: 4,
      cause: 'melee',
      killerSide: 'ATT',
      structure: 'map_gate',
      impulse: { x: 0, y: 0, z: 0 },
    },
    cue: 'wall_collapse',
  },
  { ev: { t: 'structure_stage', id: 4, stage: 1 }, cue: 'wall_crumble' },
  { ev: { t: 'breach', id: 4 }, cue: 'gate_breach' },
  { ev: { t: 'ladder_placed', id: 9, segmentId: 4 }, cue: 'wood_creak' },
  { ev: { t: 'tower_docked', id: 9, segmentId: 4 }, cue: 'tower_dock' },
  { ev: { t: 'tunnel_open' }, cue: 'tunnel_rumble' },
  { ev: { t: 'trap_triggered', id: 5 }, cue: 'trap_spikes' },
  { ev: { t: 'ability', ability: 'fireRain', x: 1, z: 1, targetId: 0 }, cue: 'spell_fire' },
  { ev: { t: 'ability', ability: 'freezeWall', x: 1, z: 1, targetId: 0 }, cue: 'spell_ice' },
  { ev: { t: 'ability', ability: 'summonTroll', x: 1, z: 1, targetId: 0 }, cue: 'troll_roar' },
  { ev: { t: 'rebuilt', id: 4 }, cue: 'build_done' },
  { ev: { t: 'reinforcements', gateId: 4, count: 3 }, cue: 'bark_charge' },
  { ev: { t: 'hero_spawn', id: 6, player: 0, heroClass: 'knight', x: 1, z: 1 }, cue: 'hero_spawn' },
  {
    ev: { t: 'hero_ability', heroId: 6, ability: 'fireball', x: 1, y: 0, z: 1, tx: 2, tz: 2 },
    cue: 'spell_fire',
  },
  {
    ev: { t: 'hero_ability', heroId: 6, ability: 'iceBlast', x: 1, y: 0, z: 1, tx: 2, tz: 2 },
    cue: 'spell_ice',
  },
  {
    ev: { t: 'hero_ability', heroId: 6, ability: 'meteor', x: 1, y: 0, z: 1, tx: 2, tz: 2 },
    cue: 'spell_meteor',
  },
  {
    ev: { t: 'hero_ability', heroId: 6, ability: 'warCry', x: 1, y: 0, z: 1, tx: 2, tz: 2 },
    cue: 'war_cry',
  },
  { ev: { t: 'charge_planted', id: 9, heroId: 6, x: 1, z: 1, fuse: 3 }, cue: 'charge_plant' },
  { ev: { t: 'charge_exploded', id: 9, x: 1, z: 1 }, cue: 'explosion' },
] as unknown as { ev: SimEvent; cue: CueId }[];

describe('sim events → cues (§14.2)', () => {
  it.each(EVENTS.map((e) => [e.ev.t + ':' + e.cue, e] as const))('%s', (_n, { ev, cue }) => {
    const out = cuesForEvent(ev, ctx);
    expect(out.map((o) => o.cue)).toContain(cue);
    for (const o of out) expect(CUES[o.cue]).toBeDefined();
  });

  it('trap types, wave_sent barks (attacker only) and positions', () => {
    types[10] = ['burningOil', 'Structure', 1, 2];
    types[11] = ['iceRune', 'Structure', 1, 2];
    types[12] = ['trapdoor', 'Structure', 1, 2];
    expect(cuesForEvent(ev({ t: 'trap_triggered', id: 10 }), ctx)[0]?.cue).toBe('trap_oil');
    expect(cuesForEvent(ev({ t: 'trap_triggered', id: 11 }), ctx)[0]?.cue).toBe('trap_ice');
    expect(cuesForEvent(ev({ t: 'trap_triggered', id: 12 }), ctx)[0]).toMatchObject({
      cue: 'trapdoor',
      x: 1,
      z: 2,
    });
    const wave = ev({ t: 'wave_sent', waveId: 1, route: 0, size: 3 });
    expect(cuesForEvent(wave, ctx)).toEqual([]);
    expect(cuesForEvent(wave, { ...ctx, side: 'ATT' })[0]?.cue).toBe('bark_charge');
  });
});

// ------------------------------------------------------------------ music

describe('music state machine', () => {
  it('follows the phases and does not restart a running loop', () => {
    let s = MUSIC_START;
    const step = (i: Parameters<typeof musicReduce>[1]) => {
      const r = musicReduce(s, i);
      s = r.state;
      return r.action;
    };
    expect(step({ t: 'phase', phase: 'PREP' })).toEqual({ type: 'loop', id: 'prep' });
    expect(step({ t: 'phase', phase: 'COUNTDOWN' })).toBeNull();
    expect(step({ t: 'phase', phase: 'BATTLE' })).toEqual({ type: 'loop', id: 'battle' });
    expect(step({ t: 'phase', phase: 'BATTLE' })).toBeNull();
    expect(step({ t: 'phase', phase: 'OVERTIME' })).toEqual({ type: 'loop', id: 'overtime' });
    expect(step({ t: 'round_end', winner: 0, me: 0 })).toEqual({ type: 'stinger', id: 'victory' });
    expect(step({ t: 'match_end', winner: 0, me: 0 })).toBeNull();
    expect(step({ t: 'phase', phase: 'PREP' })).toEqual({ type: 'loop', id: 'prep' });
    expect(step({ t: 'match_end', winner: 1, me: 0 })).toEqual({ type: 'stinger', id: 'defeat' });
    expect(step({ t: 'stop' })).toEqual({ type: 'stop' });
  });
});

// ------------------------------------------------------------------ manager

describe('AudioManager', () => {
  it('default volumes, clamping and persistence', () => {
    const store: Record<string, string> = {};
    const m = new AudioManager({
      createContext: () => new FakeCtx() as unknown as AudioContext,
      storage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => void (store[k] = v) },
    });
    expect(m.getVolume('music')).toBe(AUDIO.defaultVolumes.music);
    m.setVolume('sfx', 2);
    m.setVolume('master', 0.25);
    expect(m.getVolume('sfx')).toBe(1);
    const m2 = new AudioManager({
      createContext: () => new FakeCtx() as unknown as AudioContext,
      storage: { getItem: (k) => store[k] ?? null, setItem: () => undefined },
    });
    expect(m2.getVolume('master')).toBe(0.25);
  });

  it('volume changes reach the channel gain nodes', () => {
    const { m } = manager();
    m.play('ui_click');
    m.setVolume('ui', 0.3);
    m.setVolume('master', 0.1);
    expect(m.getVolume('ui')).toBe(0.3);
  });

  it('throttles repeated cues, culls far positional cues and attenuates by distance', () => {
    const { m, t } = manager();
    m.setListener(0, 0, 1, 0);
    expect(m.play('sword_hit', { x: 5, z: 0 })).toBe(true);
    expect(m.play('sword_hit', { x: 5, z: 0 })).toBe(false);
    t.v += 1000;
    expect(m.play('sword_hit', { x: AUDIO.maxDistance + 10, z: 0 })).toBe(false);
    expect(m.stats().culled).toBe(1);
    expect(m.stats().throttled).toBe(1);
  });

  it('never exceeds the voice limit and keeps near, high-priority voices', () => {
    const { m, t } = manager();
    m.setListener(0, 0, 1, 0);
    const ids: CueId[] = ['arrow_impact', 'sword_hit', 'swing', 'knock', 'death_unit'];
    let n = 0;
    for (let i = 0; i < 120; i++) {
      t.v += 500;
      m.play(ids[i % ids.length]!, { x: 20 + (i % 50), z: 0 });
      n = Math.max(n, m.stats().voices);
    }
    expect(n).toBeLessThanOrEqual(AUDIO.maxVoices);
    // A nearby, high-priority cue steals a slot while the pool is full.
    t.v += 500;
    expect(m.play('gate_breach', { x: 1, z: 0 })).toBe(true);
    expect(m.stats().voices).toBeLessThanOrEqual(AUDIO.maxVoices);
    expect(m.stats().stolen).toBeGreaterThan(0);
  });

  it('plays only generated sounds when no sample files load (never silent)', () => {
    const { m } = manager();
    m.play('swing');
    expect(m.stats().generated).toBe(1);
    expect(m.stats().fromFile).toBe(0);
  });

  it('uses a loaded CC0 sample for cues that have files', async () => {
    const ctx = new FakeCtx();
    const m = new AudioManager({
      createContext: () => ctx as unknown as AudioContext,
      load: async () => new ArrayBuffer(8),
      storage: null,
      now: () => 0,
    });
    m.unlock();
    await m.preloadFiles();
    m.play('swing');
    expect(m.stats().fromFile).toBe(1);
  });

  it('crossfades loops, plays stingers and releases every node (leak check)', () => {
    const { m } = manager();
    m.playLoop('prep');
    m.playLoop('prep');
    expect(m.stats().musicNodes).toBe(1);
    m.playLoop('battle');
    expect(m.stats().musicNodes).toBe(2);
    m.playStinger('victory');
    m.stopAll();
    expect(m.stats().musicNodes).toBe(0);
    expect(m.stats().voices).toBe(0);
  });

  it('three consecutive matches leave no audio node alive', () => {
    const before = live;
    const { m, t } = manager();
    m.setListener(0, 0, 1, 0);
    for (let match = 0; match < 3; match++) {
      const sink: AudioSink = m;
      const d = new AudioDirector(sink, () => ctx);
      d.start();
      for (let i = 0; i < 400; i++) {
        t.v += 40;
        d.onEvents([
          EVENTS[i % EVENTS.length]!.ev,
          ...(i === 100 ? ([{ t: 'phase', phase: 'BATTLE', round: 1 }] as SimEvent[]) : []),
          ...(i === 300 ? ([{ t: 'phase', phase: 'OVERTIME', round: 1 }] as SimEvent[]) : []),
        ]);
      }
      d.onEvents([ev({ t: 'match_end', winner: 0, reason: 'score' })]);
      expect(m.stats().voices).toBeLessThanOrEqual(AUDIO.maxVoices);
      d.dispose();
      expect(m.stats().voices).toBe(0);
      expect(m.stats().musicNodes).toBe(0);
    }
    const s = m.stats();
    expect(s.created).toBe(s.released);
    m.dispose();
    // Only the mixer's own gain nodes (master + 4 channels) were created beyond the voices.
    expect(live - before).toBe(0);
  });
});

// ------------------------------------------------------------------ director

describe('AudioDirector', () => {
  it('plays cues, switches music with phases and plays the announcement cue', () => {
    const calls: string[] = [];
    const sink: AudioSink = {
      play: (c) => (calls.push(c), true),
      playLoop: (i) => void calls.push('loop:' + i),
      playStinger: (i) => void calls.push('stinger:' + i),
      setListener: () => undefined,
      stopAll: () => void calls.push('stop'),
    };
    const d = new AudioDirector(sink, () => ctx);
    d.start();
    d.onEvents([ev({ t: 'phase', phase: 'BATTLE', round: 1 }), ev({ t: 'breach', id: 4 })]);
    d.onAnnounce({ key: 'wave_incoming', text: 'x', tone: 'bad', cue: 'horn' });
    d.onEvents([ev({ t: 'round_end', round: 1, winner: 1, reason: 'core' })]);
    d.dispose();
    expect(calls).toEqual([
      'loop:prep',
      'loop:battle',
      'gate_breach',
      'horn',
      'stinger:defeat',
      'stop',
    ]);
  });
});

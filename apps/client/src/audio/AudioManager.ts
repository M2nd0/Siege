/**
 * Audio manager (TECH_PLAN §14.2, P14): mixer channels (master, music, sfx, voice, UI), a 32-voice
 * limit with distance-based priority, positional cues (gain by distance, stereo pan), a music
 * player with 1.5 s crossfades and stingers. Everything is generated or decoded into
 * `AudioBuffer`s once; every node a voice creates is disconnected when it ends or is stolen
 * (`stats()` shows created and released counts for the leak test).
 */
import { AUDIO, AUDIO_CHANNELS, type AudioChannel } from '@siege/shared';
import { CUES, sampleFiles, type CueDef, type CueId } from './cues';
import type { LoopId, StingerId } from './music';
import { renderCue, renderTrack } from './synth';

export interface AudioStats {
  played: number;
  dropped: number;
  stolen: number;
  culled: number;
  throttled: number;
  voices: number;
  /** Nodes created by voices and music, and nodes released again. */
  created: number;
  released: number;
  musicNodes: number;
  /** Cues played from a CC0 sample file vs generated. */
  fromFile: number;
  generated: number;
}

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  pan: StereoPannerNode | null;
  score: number;
  done: boolean;
}

interface MusicNode {
  src: AudioBufferSourceNode;
  gain: GainNode;
  done: boolean;
}

export interface AudioDeps {
  createContext?: () => AudioContext | null;
  load?: (url: string) => Promise<ArrayBuffer | null>;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  now?: () => number;
  random?: () => number;
}

const KEY = 'siege.audio';
const SILENT_FLOOR = 0.0001;

function defaultContext(): AudioContext | null {
  const g = globalThis as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  return Ctor ? new Ctor() : null;
}

async function defaultLoad(url: string): Promise<ArrayBuffer | null> {
  try {
    const r = await fetch(url);
    return r.ok ? await r.arrayBuffer() : null;
  } catch {
    return null;
  }
}

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private channels = new Map<AudioChannel, GainNode>();
  private voices: Voice[] = [];
  private musicNodes: MusicNode[] = [];
  private currentLoop: { id: LoopId; node: MusicNode } | null = null;
  private cueBuf = new Map<string, AudioBuffer>();
  private fileBuf = new Map<string, AudioBuffer>();
  private trackBuf = new Map<string, AudioBuffer>();
  private lastPlay = new Map<string, number>();
  private listener = { x: 0, z: 0, rx: 1, rz: 0 };
  private volumes: Record<AudioChannel, number>;
  private filesLoading: Promise<void> | null = null;
  private readonly s: AudioStats = {
    played: 0,
    dropped: 0,
    stolen: 0,
    culled: 0,
    throttled: 0,
    voices: 0,
    created: 0,
    released: 0,
    musicNodes: 0,
    fromFile: 0,
    generated: 0,
  };
  /** Cue names played, newest last (tests and `?debug` overlays). */
  readonly log: string[] = [];

  constructor(private readonly deps: AudioDeps = {}) {
    this.volumes = { ...AUDIO.defaultVolumes };
    this.loadVolumes();
  }

  // ------------------------------------------------------------------ settings

  private store(): Pick<Storage, 'getItem' | 'setItem'> | null {
    if (this.deps.storage !== undefined) return this.deps.storage;
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  }

  private loadVolumes(): void {
    try {
      const raw = this.store()?.getItem(KEY);
      if (!raw) return;
      const o = JSON.parse(raw) as Partial<Record<AudioChannel, number>>;
      for (const c of AUDIO_CHANNELS) {
        const v = o[c];
        if (typeof v === 'number' && v >= 0 && v <= 1) this.volumes[c] = v;
      }
    } catch {
      /* corrupt or blocked storage: defaults */
    }
  }

  getVolume(c: AudioChannel): number {
    return this.volumes[c];
  }

  /** Sets a channel volume (0..1), persists it and applies it at once. */
  setVolume(c: AudioChannel, v: number): void {
    this.volumes[c] = Math.min(1, Math.max(0, v));
    try {
      this.store()?.setItem(KEY, JSON.stringify(this.volumes));
    } catch {
      /* ignore */
    }
    this.applyVolume(c);
  }

  private applyVolume(c: AudioChannel): void {
    const node = c === 'master' ? this.master : this.channels.get(c);
    if (!node || !this.ctx) return;
    node.gain.setTargetAtTime(this.volumes[c], this.ctx.currentTime, 0.02);
  }

  // ------------------------------------------------------------------ context

  private get now(): number {
    return this.deps.now?.() ?? performance.now();
  }

  /** Creates the context and the mixer on first use. False when Web Audio is unavailable. */
  private ensure(): boolean {
    if (this.ctx) return true;
    let ctx: AudioContext | null = null;
    try {
      ctx = (this.deps.createContext ?? defaultContext)();
    } catch {
      ctx = null;
    }
    if (!ctx) return false;
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.volumes.master;
    master.connect(ctx.destination);
    this.master = master;
    for (const c of AUDIO_CHANNELS) {
      if (c === 'master') continue;
      const g = ctx.createGain();
      g.gain.value = this.volumes[c];
      g.connect(master);
      this.channels.set(c, g);
    }
    return true;
  }

  /** Call from a user gesture: browsers keep the context suspended until then. */
  unlock(): void {
    if (!this.ensure()) return;
    if (this.ctx!.state === 'suspended') void this.ctx!.resume().catch(() => undefined);
    this.preloadFiles();
  }

  /** Loads the CC0 sample files in the background; cues fall back to recipes meanwhile. */
  preloadFiles(): Promise<void> {
    if (this.filesLoading) return this.filesLoading;
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve();
    const load = this.deps.load ?? defaultLoad;
    this.filesLoading = Promise.all(
      sampleFiles().map(async (f) => {
        const raw = await load(`/audio/${f}.ogg`);
        if (!raw) return;
        try {
          this.fileBuf.set(f, await ctx.decodeAudioData(raw));
        } catch {
          /* decode failure: the recipe plays */
        }
      }),
    ).then(() => undefined);
    return this.filesLoading;
  }

  /** Listener position on the ground and the unit vector pointing to its right. */
  setListener(x: number, z: number, rightX: number, rightZ: number): void {
    this.listener.x = x;
    this.listener.z = z;
    this.listener.rx = rightX;
    this.listener.rz = rightZ;
  }

  // ------------------------------------------------------------------ buffers

  private makeBuffer(data: Float32Array): AudioBuffer {
    const b = this.ctx!.createBuffer(1, data.length, AUDIO.synthRate);
    b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    return b;
  }

  private bufferFor(cue: CueId): { buf: AudioBuffer; file: boolean } {
    const def: CueDef = CUES[cue];
    const files = (def.files ?? []).filter((f) => this.fileBuf.has(f));
    if (files.length) {
      const f = files[Math.floor((this.deps.random?.() ?? Math.random()) * files.length)]!;
      return { buf: this.fileBuf.get(f)!, file: true };
    }
    let b = this.cueBuf.get(cue);
    if (!b) {
      b = this.makeBuffer(renderCue(cue));
      this.cueBuf.set(cue, b);
    }
    return { buf: b, file: false };
  }

  // ------------------------------------------------------------------ voices

  private release(v: Voice): void {
    if (v.done) return;
    v.done = true;
    try {
      v.src.stop();
    } catch {
      /* not started or already stopped */
    }
    v.src.disconnect();
    v.gain.disconnect();
    v.pan?.disconnect();
    this.s.released += v.pan ? 3 : 2;
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }

  /**
   * Plays a cue. `x`/`z` place a positional cue in the world; without them it is heard at full
   * level. Returns false when it was skipped (cooldown, too far, voice limit, no audio).
   */
  play(cue: CueId, at?: { x?: number; z?: number }): boolean {
    if (!this.ensure()) return false;
    const ctx = this.ctx!;
    const def: CueDef = CUES[cue];
    const t = this.now;
    const cd = def.cooldownMs ?? AUDIO.defaultCooldownMs;
    const last = this.lastPlay.get(cue);
    if (last !== undefined && t - last < cd) {
      this.s.throttled++;
      return false;
    }
    let dist = 0;
    let gain = def.gain;
    let pan = 0;
    if (def.positional && at?.x !== undefined && at.z !== undefined) {
      const dx = at.x - this.listener.x;
      const dz = at.z - this.listener.z;
      dist = Math.hypot(dx, dz);
      if (dist > AUDIO.maxDistance) {
        this.s.culled++;
        return false;
      }
      gain *= 1 / (1 + AUDIO.rolloff * Math.max(0, dist - AUDIO.refDistance));
      // Pan by the direction relative to the camera's right vector.
      pan = dist > 1 ? ((dx * this.listener.rx + dz * this.listener.rz) / dist) * AUDIO.maxPan : 0;
    }
    const score = def.priority * 1000 - dist;
    if (this.voices.length >= AUDIO.maxVoices) {
      let worst = this.voices[0]!;
      for (const v of this.voices) if (v.score < worst.score) worst = v;
      if (worst.score >= score) {
        this.s.dropped++;
        return false;
      }
      this.release(worst);
      this.s.stolen++;
    }
    this.lastPlay.set(cue, t);
    const { buf, file } = this.bufferFor(cue);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const jitter = (this.deps.random?.() ?? Math.random()) * 2 - 1;
    src.playbackRate.value = 1 + jitter * AUDIO.rateJitter;
    const g = ctx.createGain();
    g.gain.value = gain;
    let p: StereoPannerNode | null = null;
    src.connect(g);
    if (def.positional && ctx.createStereoPanner) {
      p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      p.connect(this.channels.get(def.channel)!);
    } else {
      g.connect(this.channels.get(def.channel)!);
    }
    const v: Voice = { src, gain: g, pan: p, score, done: false };
    src.onended = () => this.release(v);
    this.voices.push(v);
    this.s.created += p ? 3 : 2;
    src.start();
    this.s.played++;
    if (file) this.s.fromFile++;
    else this.s.generated++;
    this.log.push(cue);
    if (this.log.length > 400) this.log.splice(0, 200);
    return true;
  }

  // ------------------------------------------------------------------ music

  private trackBuffer(id: LoopId | StingerId): AudioBuffer {
    let b = this.trackBuf.get(id);
    if (!b) {
      b = this.makeBuffer(renderTrack(id));
      this.trackBuf.set(id, b);
    }
    return b;
  }

  private releaseMusic(n: MusicNode): void {
    if (n.done) return;
    n.done = true;
    try {
      n.src.stop();
    } catch {
      /* already stopped */
    }
    n.src.disconnect();
    n.gain.disconnect();
    this.s.released += 2;
    const i = this.musicNodes.indexOf(n);
    if (i >= 0) this.musicNodes.splice(i, 1);
  }

  private startMusic(buf: AudioBuffer, loop: boolean, fadeIn: number): MusicNode {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = loop;
    const gain = ctx.createGain();
    gain.gain.value = fadeIn > 0 ? SILENT_FLOOR : 1;
    if (fadeIn > 0) gain.gain.linearRampToValueAtTime(1, ctx.currentTime + fadeIn);
    src.connect(gain);
    gain.connect(this.channels.get('music')!);
    const n: MusicNode = { src, gain, done: false };
    src.onended = () => this.releaseMusic(n);
    this.musicNodes.push(n);
    this.s.created += 2;
    src.start();
    return n;
  }

  private fadeOut(n: MusicNode, sec: number): void {
    const ctx = this.ctx!;
    const g = n.gain.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(g.value, ctx.currentTime);
    g.linearRampToValueAtTime(SILENT_FLOOR, ctx.currentTime + sec);
    // Released when the ramp has finished (timer: the buffer itself may loop for ever).
    setTimeout(() => this.releaseMusic(n), sec * 1000 + 60);
  }

  /** Crossfades to a loop (no-op when it is already playing). */
  playLoop(id: LoopId): void {
    if (!this.ensure()) return;
    if (this.currentLoop?.id === id && !this.currentLoop.node.done) return;
    const prev = this.currentLoop;
    if (prev) this.fadeOut(prev.node, AUDIO.crossfadeSec);
    this.currentLoop = {
      id,
      node: this.startMusic(this.trackBuffer(id), true, AUDIO.crossfadeSec),
    };
    this.log.push(`music:${id}`);
  }

  /** Fades the loop out and plays a stinger once. */
  playStinger(id: StingerId): void {
    if (!this.ensure()) return;
    if (this.currentLoop) {
      this.fadeOut(this.currentLoop.node, AUDIO.stingerFadeSec);
      this.currentLoop = null;
    }
    this.startMusic(this.trackBuffer(id), false, 0);
    this.log.push(`music:${id}`);
  }

  stopMusic(): void {
    for (const n of [...this.musicNodes]) this.releaseMusic(n);
    this.currentLoop = null;
  }

  /** Stops and releases every voice and music node (match end, leaving a match). */
  stopAll(): void {
    for (const v of [...this.voices]) this.release(v);
    this.stopMusic();
  }

  /** Releases everything and closes the context. */
  dispose(): void {
    this.stopAll();
    for (const g of this.channels.values()) g.disconnect();
    this.channels.clear();
    this.master?.disconnect();
    this.master = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.cueBuf.clear();
    this.trackBuf.clear();
    this.fileBuf.clear();
    this.filesLoading = null;
  }

  stats(): AudioStats {
    return { ...this.s, voices: this.voices.length, musicNodes: this.musicNodes.length };
  }
}

/** The game's audio manager. */
export const audio = new AudioManager();

let unlockInstalled = false;
/** First pointer or key press unlocks the audio context (browser autoplay policy). */
export function installAudioUnlock(): void {
  if (unlockInstalled || typeof window === 'undefined') return;
  unlockInstalled = true;
  const h = (): void => audio.unlock();
  window.addEventListener('pointerdown', h, { capture: true });
  window.addEventListener('keydown', h, { capture: true });
}

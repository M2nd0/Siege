/**
 * Graphics setting (TECH_PLAN §11.3). Resolution order: `?gfx=` URL override, the player's own
 * choice (`siege.gfx`), the preset picked by the first-start probe (`siege.gfx.auto`), then
 * `GFX_DEFAULT`.
 */
import { GFX, GFX_DEFAULT, GFX_LEVELS, GFX_PROBE, type GfxLevel } from '@siege/shared';

const KEY = 'siege.gfx';
const AUTO_KEY = 'siege.gfx.auto';

export function isGfxLevel(v: unknown): v is GfxLevel {
  return typeof v === 'string' && (GFX_LEVELS as readonly string[]).includes(v);
}

export interface GfxProbeResult {
  level: GfxLevel;
  medianMs: number;
  frames: number;
}

/** Pure: preset for a median frame time (ms). */
export function levelForFrameTime(medianMs: number): GfxLevel {
  if (medianMs > GFX_PROBE.lowAboveMs) return 'low';
  if (medianMs > GFX_PROBE.mediumAboveMs) return 'medium';
  return 'high';
}

/** Pure: result of a probe from raw frame times (ms), warm-up frames dropped; null = too few (< minFrames). */
export function evaluateProbe(frameMs: readonly number[]): GfxProbeResult | null {
  // A very slow machine renders few frames in the window: keep at least half of them.
  const t = frameMs
    .slice(Math.min(GFX_PROBE.warmupFrames, frameMs.length >> 1))
    .sort((a, b) => a - b);
  if (t.length < GFX_PROBE.minFrames) return null;
  const medianMs = t[Math.floor(t.length / 2)]!;
  return { level: levelForFrameTime(medianMs), medianMs, frames: t.length };
}

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null; // storage blocked
  }
}

function write(key: string, v: string | null): void {
  try {
    if (v === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, v);
  } catch {
    /* ignore */
  }
}

/** The player's explicit choice, or null for "Auto". */
export function getUserGfx(): GfxLevel | null {
  const s = read(KEY);
  return isGfxLevel(s) ? s : null;
}

/** The stored probe result, if the probe has run. */
export function getProbeResult(): GfxProbeResult | null {
  try {
    const r = JSON.parse(read(AUTO_KEY) ?? 'null') as GfxProbeResult | null;
    return r && isGfxLevel(r.level) ? r : null;
  } catch {
    return null;
  }
}

export function getGfxLevel(): GfxLevel {
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? '').get('gfx');
    if (isGfxLevel(q)) return q;
  } catch {
    /* no location */
  }
  return getUserGfx() ?? getProbeResult()?.level ?? GFX_DEFAULT;
}

/** Stores the player's choice; 'auto' removes it (the probe result applies again). */
export function setGfxLevel(l: GfxLevel | 'auto'): void {
  write(KEY, l === 'auto' ? null : l);
}

export const getGfx = (): (typeof GFX)[GfxLevel] => GFX[getGfxLevel()];

/** True when the first-start probe should run now (once per browser profile, never headless). */
export function shouldProbe(): boolean {
  if (getUserGfx() || getProbeResult()) return false;
  if (typeof navigator !== 'undefined' && navigator.webdriver) return false;
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? '');
    if (q.has('gfx')) return false;
  } catch {
    /* ignore */
  }
  return true;
}

export function storeProbeResult(r: GfxProbeResult): void {
  write(AUTO_KEY, JSON.stringify(r));
}

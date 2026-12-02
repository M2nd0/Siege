/** Graphics setting (TECH_PLAN §11.3): stored in localStorage, `?gfx=low|medium|high` overrides. */
import { GFX, GFX_DEFAULT, GFX_LEVELS, type GfxLevel } from '@siege/shared';

const KEY = 'siege.gfx';

export function isGfxLevel(v: unknown): v is GfxLevel {
  return typeof v === 'string' && (GFX_LEVELS as readonly string[]).includes(v);
}

export function getGfxLevel(): GfxLevel {
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? '').get('gfx');
    if (isGfxLevel(q)) return q;
    const s = globalThis.localStorage?.getItem(KEY);
    if (isGfxLevel(s)) return s;
  } catch {
    /* storage blocked */
  }
  return GFX_DEFAULT;
}

export function setGfxLevel(l: GfxLevel): void {
  try {
    globalThis.localStorage?.setItem(KEY, l);
  } catch {
    /* ignore */
  }
}

export const getGfx = (): (typeof GFX)[GfxLevel] => GFX[getGfxLevel()];

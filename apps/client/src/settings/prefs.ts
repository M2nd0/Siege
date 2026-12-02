/** Small persisted preferences (TECH_PLAN §11.7): mouse sensitivity. Gfx and audio persist in their own modules. */
import { HERO_VIEW } from '@siege/shared';

const KEY = 'siege.sensitivity';
/** Slider range as a multiple of the default. */
export const SENS_RANGE = { min: 0.25, max: 3 } as const;

export function getSensitivity(): number {
  try {
    const n = Number(globalThis.localStorage?.getItem(KEY));
    if (n > 0) return n;
  } catch {
    /* ignore */
  }
  return HERO_VIEW.sensitivity;
}

export function setSensitivity(v: number): void {
  try {
    globalThis.localStorage?.setItem(KEY, String(v));
  } catch {
    /* ignore */
  }
}

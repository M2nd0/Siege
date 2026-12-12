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

const FPS_KEY = 'siege.showFps';

/** FPS counter overlay on/off (off by default; `?fps=1` forces it on). */
export function getShowFps(): boolean {
  try {
    if (new URLSearchParams(globalThis.location?.search ?? '').get('fps') === '1') return true;
    return globalThis.localStorage?.getItem(FPS_KEY) === '1';
  } catch {
    return false;
  }
}

export function setShowFps(on: boolean): void {
  try {
    globalThis.localStorage?.setItem(FPS_KEY, on ? '1' : '0');
  } catch {
    /* ignore */
  }
  globalThis.dispatchEvent?.(new Event('siege-prefs'));
}

const INVERT_KEY = 'siege.invertRotate';

/** "Invert camera rotation" (commander RMB drag), off by default. */
export function getInvertRotate(): boolean {
  try {
    return globalThis.localStorage?.getItem(INVERT_KEY) === '1';
  } catch {
    return false;
  }
}

export function setInvertRotate(on: boolean): void {
  try {
    globalThis.localStorage?.setItem(INVERT_KEY, on ? '1' : '0');
  } catch {
    /* ignore */
  }
}

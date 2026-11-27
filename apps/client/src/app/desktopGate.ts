import { useEffect, useState } from 'react';

/** Minimum viewport width for SIEGE (TECH_PLAN §1). */
export const MIN_DESKTOP_WIDTH = 1280;
export const GATE_MESSAGE = 'SIEGE requires a PC with mouse and keyboard';

/** True on touch-only devices (no fine pointer such as a mouse). */
function isTouchOnly(): boolean {
  if (typeof window.matchMedia !== 'function') return false;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const fine = window.matchMedia('(any-pointer: fine)').matches;
  return coarse && !fine;
}

export function isDesktopSupported(): boolean {
  return window.innerWidth >= MIN_DESKTOP_WIDTH && !isTouchOnly();
}

/** Re-evaluates the desktop gate on window resize. */
export function useDesktopGate(): boolean {
  const [ok, setOk] = useState(isDesktopSupported);
  useEffect(() => {
    const onResize = (): void => setOk(isDesktopSupported());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return ok;
}

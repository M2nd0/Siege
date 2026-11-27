/**
 * Authoritative simulation (TECH_PLAN §5). Pure TypeScript: must not import three, react,
 * the DOM, or Cloudflare APIs. Implemented from P1 on.
 */
import { SIM } from '@siege/shared';

export const TICK_DT = SIM.TICK_DT;

/** Converts a duration in seconds to whole simulation ticks (rounded). */
export const secondsToTicks = (seconds: number): number => Math.round(seconds / TICK_DT);

/**
 * Status effects (TECH_PLAN §5.4): slow, stun, weaken, burn, invisible, buff, vulnerable.
 * Several instances of one type may be active; the strongest applies. Re-applying an instance
 * of the same strength refreshes its duration.
 */
export type StatusType = 'slow' | 'stun' | 'weaken' | 'burn' | 'invisible' | 'buff' | 'vulnerable';

export interface StatusInstance {
  /** Primary strength: fraction (slow, weaken, buff speed, vulnerable) or dps (burn). */
  a: number;
  /** Secondary strength: buff damage fraction. */
  b: number;
  /** Last tick (exclusive) on which the effect is active. */
  until: number;
  /** Entity that applied it (burn damage attribution). */
  sourceId: number;
}

export type StatusSet = Partial<Record<StatusType, StatusInstance[]>>;

export function applyStatus(
  set: StatusSet,
  type: StatusType,
  now: number,
  durationTicks: number,
  a = 1,
  b = 0,
  sourceId = 0,
): void {
  const until = now + durationTicks;
  const list = (set[type] ??= []);
  for (const inst of list) {
    if (inst.a === a && inst.b === b) {
      if (until > inst.until) inst.until = until;
      inst.sourceId = sourceId;
      return;
    }
  }
  list.push({ a, b, until, sourceId });
}

/** Strongest primary strength of an active effect type, 0 if none. */
export function statusA(set: StatusSet, type: StatusType, now: number): number {
  const list = set[type];
  if (!list) return 0;
  let best = 0;
  for (const inst of list) if (inst.until > now && inst.a > best) best = inst.a;
  return best;
}

/** Strongest secondary strength of an active effect type, 0 if none. */
export function statusB(set: StatusSet, type: StatusType, now: number): number {
  const list = set[type];
  if (!list) return 0;
  let best = 0;
  for (const inst of list) if (inst.until > now && inst.b > best) best = inst.b;
  return best;
}

export function hasStatus(set: StatusSet, type: StatusType, now: number): boolean {
  const list = set[type];
  return !!list && list.some((i) => i.until > now);
}

/** Strongest active instance (used for burn attribution). */
export function strongestStatus(
  set: StatusSet,
  type: StatusType,
  now: number,
): StatusInstance | null {
  const list = set[type];
  if (!list) return null;
  let best: StatusInstance | null = null;
  for (const inst of list) if (inst.until > now && (!best || inst.a > best.a)) best = inst;
  return best;
}

/** Removes expired instances. */
export function pruneStatuses(set: StatusSet, now: number): void {
  for (const key of Object.keys(set) as StatusType[]) {
    const list = set[key];
    if (!list) continue;
    const kept = list.filter((i) => i.until > now);
    if (kept.length === 0) delete set[key];
    else set[key] = kept;
  }
}

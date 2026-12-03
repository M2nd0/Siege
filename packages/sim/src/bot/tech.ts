import { BUILDINGS, BUILDING_TYPES, type PlayerView, type TechItem } from '@siege/shared';

/** Which production buildings unlock an item (v1.1 §4), built once from the balance config. */
const UNLOCKED_BY = new Map<TechItem, string[]>();
for (const t of BUILDING_TYPES) {
  for (const item of BUILDINGS[t].unlocks) {
    const list = UNLOCKED_BY.get(item) ?? [];
    list.push(t);
    UNLOCKED_BY.set(item, list);
  }
}

/**
 * The item can be bought / placed now: no building gates it, or one of its finished own
 * buildings is in the view's tech state. The bots only send commands that pass this check, so
 * a locked purchase never counts as an invalid command.
 */
export function available(view: PlayerView, item: TechItem): boolean {
  const by = UNLOCKED_BY.get(item);
  if (!by) return true;
  return by.some((b) => view.tech.includes(b as never));
}

/** Client view of the v1.1 tech tree (§4): which building unlocks an item, and whether it is met. */
import {
  BUILDINGS,
  BUILDING_TYPES,
  type BuildingType,
  type TechItem,
  UNIT_TYPES,
  type UnitType,
} from '@siege/shared';

const UNLOCKED_BY = new Map<TechItem, BuildingType[]>();
for (const t of BUILDING_TYPES) {
  for (const item of BUILDINGS[t].unlocks) {
    const list = UNLOCKED_BY.get(item) ?? [];
    list.push(t);
    UNLOCKED_BY.set(item, list);
  }
}

export const unlockersOf = (item: TechItem): readonly BuildingType[] => UNLOCKED_BY.get(item) ?? [];

/** Locked = some building unlocks the item and none of those is finished (`tech` of the view). */
export function isLocked(item: TechItem, tech: readonly BuildingType[]): boolean {
  const by = UNLOCKED_BY.get(item);
  return !!by && !by.some((b) => tech.includes(b));
}

/** Tooltip line naming the required building(s), or null when unlocked. */
export function lockReason(
  item: TechItem,
  tech: readonly BuildingType[],
  name: (t: string) => string,
): string | null {
  if (!isLocked(item, tech)) return null;
  return `Locked — needs ${unlockersOf(item).map(name).join(' or ')}`;
}

/** Why a building cannot be started now (its own prerequisite), or null. */
export function buildingLockReason(
  type: BuildingType,
  tech: readonly BuildingType[],
  name: (t: string) => string,
): string | null {
  const req = BUILDINGS[type].requires;
  return req && !tech.includes(req) ? `Locked — needs ${name(req)}` : null;
}

/** Units a finished building lets its owner buy. */
export function unitsOf(type: string): UnitType[] {
  const d = (BUILDINGS as Record<string, { unlocks: readonly TechItem[] } | undefined>)[type];
  return (d?.unlocks ?? []).filter((i): i is UnitType =>
    (UNIT_TYPES as readonly string[]).includes(i),
  );
}

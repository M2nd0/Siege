import { BUILDINGS, type BuildingType } from '@siege/shared';
import { afterAll, beforeAll } from 'vitest';

/**
 * Buildings are instant in the real balance. The construction-site code stays, so tests of it
 * give the buildings their old build times for the duration of the file.
 */
const OLD: Partial<Record<BuildingType, number>> = {
  supplyCamp: 10,
  lumberCamp: 12,
  treasury: 12,
  market: 10,
  armory: 12,
  archeryRange: 12,
  siegeWorkshop: 18,
  greatWorkshop: 20,
  sappersLodge: 15,
  shrine: 15,
  barracks: 12,
  chapel: 12,
  forge: 15,
  mageTower: 15,
  listeningStation: 10,
};

export function useLegacyBuildTimes(): void {
  const saved = new Map<BuildingType, number>();
  beforeAll(() => {
    for (const [t, s] of Object.entries(OLD) as [BuildingType, number][]) {
      saved.set(t, BUILDINGS[t].buildSeconds);
      (BUILDINGS[t] as { buildSeconds: number }).buildSeconds = s;
    }
  });
  afterAll(() => {
    for (const [t, s] of saved) (BUILDINGS[t] as { buildSeconds: number }).buildSeconds = s;
  });
}

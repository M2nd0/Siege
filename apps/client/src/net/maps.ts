/** Makes a workshop map known to this JS context before a match on it is drawn (docs/MAP_EDITOR_PLAN.md D2). */
import { isRegisteredMap, isWorkshopId, registerMapDocument } from '@siege/shared';
import { getMap } from './api';

export async function ensureMapRegistered(mapId: string): Promise<void> {
  if (isRegisteredMap(mapId) || !isWorkshopId(mapId)) return;
  const rec = await getMap(mapId);
  registerMapDocument(rec.document);
}

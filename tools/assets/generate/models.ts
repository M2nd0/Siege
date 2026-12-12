import { CASTLE_MODELS } from './castle';
import { BUILDING_MODELS } from './castle/buildings';
import { ENV_MODELS } from './env';
import { HERO_MODELS } from './heroes';
import { SIEGE_MODELS } from './siege';
import type { ModelDef } from './types';
import { UNIT_MODELS } from './units';

export const ALL_MODELS: ModelDef[] = [
  ...HERO_MODELS,
  ...UNIT_MODELS,
  ...SIEGE_MODELS,
  ...CASTLE_MODELS,
  ...BUILDING_MODELS,
  ...ENV_MODELS,
];

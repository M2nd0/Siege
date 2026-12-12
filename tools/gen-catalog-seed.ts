// Writes supabase/migrations/0004_catalog_seed.sql from packages/shared/src/catalog.ts.
import { writeFileSync } from 'node:fs';
import { catalogSeedSql } from '../packages/shared/src/catalog';

writeFileSync(
  new URL('../supabase/migrations/0004_catalog_seed.sql', import.meta.url),
  catalogSeedSql(),
);
console.log('wrote supabase/migrations/0004_catalog_seed.sql');

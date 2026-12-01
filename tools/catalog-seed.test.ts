import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATALOG, catalogSeedSql } from '../packages/shared/src/catalog';

const migration = (name: string): string =>
  readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');

/** Ids of the rows of an `insert into public.cosmetics` seed. */
const seedIds = (sql: string): string[] =>
  [...sql.matchAll(/^\s*\('([a-z0-9_]+)','[a-z_]+',/gm)].map((m) => m[1]!);

describe('cosmetics seed (P11-1)', () => {
  it('seed files contain exactly the catalog ids', () => {
    const ids = [
      ...seedIds(migration('0002_seed.sql')),
      ...seedIds(migration('0004_catalog_seed.sql')),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual(CATALOG.map((c) => c.id).sort());
  });

  it('0004 is the generated output of the catalog', () => {
    expect(migration('0004_catalog_seed.sql')).toBe(catalogSeedSql());
  });
});

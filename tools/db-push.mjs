#!/usr/bin/env node
// Applies supabase/migrations/*.sql in order through the Supabase Management API (no CLI needed).
// Needs SUPABASE_ACCESS_TOKEN. Versions are recorded in supabase_migrations.schema_migrations,
// so the same files can also be applied by hand (SQL Editor) and by the Supabase CLI.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const REF = process.env.SUPABASE_PROJECT_REF ?? 'figzgsknjaygzcpaudzd';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
if (!TOKEN) {
  console.error('SUPABASE_ACCESS_TOKEN is not set (see README → Supabase).');
  process.exit(1);
}
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations');

async function query(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);
  return JSON.parse(text);
}

await query(`create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, name text, statements text[]);`);
const done = new Set(
  (await query('select version from supabase_migrations.schema_migrations')).map((r) => r.version),
);
for (const f of readdirSync(dir)
  .filter((x) => x.endsWith('.sql'))
  .sort()) {
  const [version, ...rest] = f.replace(/\.sql$/, '').split('_');
  if (done.has(version)) {
    console.log(`skip  ${f}`);
    continue;
  }
  const sql = readFileSync(join(dir, f), 'utf8');
  await query(
    `${sql}\n;insert into supabase_migrations.schema_migrations (version, name) values ('${version}', '${rest.join('_')}');`,
  );
  console.log(`apply ${f}`);
}

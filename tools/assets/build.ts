/**
 * `pnpm assets:build` (TECH_PLAN §14.1): picks one source per asset ID
 * (pack → Meshy → generated), optimizes with @gltf-transform (dedup, prune, weld, meshopt,
 * textures ≤ 1024 px) into apps/client/public/assets/models/, writes manifest.json and fails
 * when a budget is exceeded.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, type Document, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { ALTERNATIVE_PREFIXES, TEXTURE_MAX_PX, TOTAL_BYTES_BUDGET, triBudget } from './budgets';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = join(root, 'assets-src');
const outDir = join(root, 'apps', 'client', 'public', 'assets');
const modelsDir = join(outDir, 'models');

export type SourceKind = 'pack' | 'meshy' | 'generated';
export interface ManifestEntry {
  file: string;
  source: SourceKind;
  tris: number;
  bytes: number;
  clips: string[];
  nodes: string[];
  skinned: boolean;
}

/** Optional `assets-src/pack-map.json`: { "<asset id>": "<path inside assets-src>.glb" }. */
function packMap(): Record<string, string> {
  const f = join(src, 'pack-map.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, string>) : {};
}

function meshyFile(id: string): string | null {
  const d = join(src, 'meshy', id);
  if (!existsSync(d)) return null;
  const f = readdirSync(d).find((n) => n.endsWith('.glb'));
  return f ? join(d, f) : null;
}

export function resolveSources(): Map<string, { path: string; kind: SourceKind }> {
  const out = new Map<string, { path: string; kind: SourceKind }>();
  const gen = join(src, 'generated');
  const ids = new Set<string>();
  if (existsSync(gen))
    for (const n of readdirSync(gen)) if (n.endsWith('.glb')) ids.add(n.slice(0, -4));
  const packs = packMap();
  for (const id of Object.keys(packs)) ids.add(id);
  const meshyDir = join(src, 'meshy');
  if (existsSync(meshyDir)) for (const id of readdirSync(meshyDir)) ids.add(id);
  for (const id of [...ids].sort()) {
    const p = packs[id] ? join(src, packs[id]!) : null;
    if (p && existsSync(p)) out.set(id, { path: p, kind: 'pack' });
    else {
      const m = meshyFile(id);
      if (m) out.set(id, { path: m, kind: 'meshy' });
      else if (existsSync(join(gen, `${id}.glb`)))
        out.set(id, { path: join(gen, `${id}.glb`), kind: 'generated' });
    }
  }
  return out;
}

function nodeTris(n: Node): number {
  let t = 0;
  const mesh = n.getMesh();
  if (mesh)
    for (const p of mesh.listPrimitives()) {
      const idx = p.getIndices();
      t += (idx ? idx.getCount() : (p.getAttribute('POSITION')?.getCount() ?? 0)) / 3;
    }
  for (const c of n.listChildren()) t += nodeTris(c);
  return t;
}

/** Triangles visible at once: alternatives (damage stages, door states) count only their largest. */
export function visibleTris(doc: Document): number {
  const scene = doc.getRoot().listScenes()[0];
  if (!scene) return 0;
  let total = 0;
  for (const n of scene.listChildren()) total += nodeTris(n);
  const all: Node[] = [];
  const walk = (n: Node): void => {
    all.push(n);
    n.listChildren().forEach(walk);
  };
  scene.listChildren().forEach(walk);
  for (const prefix of ALTERNATIVE_PREFIXES) {
    const alts = all
      .filter((n) => new RegExp(`^${prefix}[a-z0-9]+$`).test(n.getName()))
      .map(nodeTris);
    if (alts.length > 1) total -= alts.reduce((a, b) => a + b, 0) - Math.max(...alts);
  }
  return Math.round(total);
}

async function main(): Promise<void> {
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.WARN))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  let sharp: unknown = null;
  try {
    sharp = (await import('sharp' as string)).default;
  } catch {
    sharp = null;
  }

  const sources = resolveSources();
  if (sources.size === 0)
    throw new Error('assets:build: no sources found; run `pnpm assets:generate` first');
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(modelsDir, { recursive: true });

  const manifest: Record<string, ManifestEntry> = {};
  const errors: string[] = [];
  let total = 0;
  for (const [id, s] of sources) {
    const doc = await io.read(s.path);
    const hasTextures = doc.getRoot().listTextures().length > 0;
    const fns = [dedup(), prune(), weld()];
    if (hasTextures && sharp)
      fns.push(
        textureCompress({ encoder: sharp as never, resize: [TEXTURE_MAX_PX, TEXTURE_MAX_PX] }),
      );
    fns.push(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    doc.setLogger(new Logger(Logger.Verbosity.WARN));
    await doc.transform(...fns);
    const file = `models/${id}.glb`;
    const buf = await io.writeBinary(doc);
    writeFileSync(join(outDir, file), buf);
    const tris = visibleTris(doc);
    const budget = triBudget(id);
    if (tris > budget) errors.push(`${id}: ${tris} triangles > budget ${budget}`);
    const names: string[] = [];
    const nodeNames = doc
      .getRoot()
      .listNodes()
      .map((n) => n.getName())
      .filter((n) => n && !names.includes(n));
    manifest[id] = {
      file,
      source: s.kind,
      tris,
      bytes: buf.byteLength,
      clips: doc
        .getRoot()
        .listAnimations()
        .map((a) => a.getName()),
      nodes: nodeNames,
      skinned: doc.getRoot().listSkins().length > 0,
    };
    total += buf.byteLength;
  }
  writeFileSync(
    join(outDir, 'manifest.json'),
    JSON.stringify({ totalBytes: total, models: manifest }, null, 1),
  );
  if (total > TOTAL_BYTES_BUDGET)
    errors.push(`total ${total} bytes > budget ${TOTAL_BYTES_BUDGET}`);
  const kinds = { pack: 0, meshy: 0, generated: 0 };
  for (const e of Object.values(manifest)) kinds[e.source]++;
  console.log(
    `assets:build ${sources.size} models (pack ${kinds.pack}, meshy ${kinds.meshy}, generated ${kinds.generated}), ${(total / 1024).toFixed(0)} KiB of ${(TOTAL_BYTES_BUDGET / 1048576).toFixed(0)} MiB`,
  );
  if (errors.length) {
    console.error('assets:build budget errors:\n' + errors.map((e) => `  - ${e}`).join('\n'));
    process.exit(1);
  }
  void statSync;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();

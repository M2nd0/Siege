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
import { dedup, meshopt, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { composeCharacter, type ComposeOps } from './compose';
import {
  ALTERNATIVE_PREFIXES,
  TEXTURE_LOW_PX,
  TEXTURE_MAX_PX,
  TOTAL_BYTES_BUDGET,
  triBudget,
} from './budgets';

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

/** Adaptation of a pack file to the game's conventions (units in m, forward +Z, named nodes). */
export interface PackOps extends ComposeOps {
  file: string;
  /** Simplify meshes until the visible triangles fit this share of the budget (0–1). */
  simplify?: number;
  /** Uniform scale applied to the whole model. */
  scale?: number;
  /** Rotation about Y in degrees (pack models face another way than +Z). */
  yaw?: number;
  /** Renames nodes called `<from>` to `<to>_0`, `<to>_1`, … (the client animates by name). */
  renameSeq?: Record<string, string>;
}

/**
 * Optional `assets-src/pack-map.json`: { "<asset id>": "<path inside assets-src>.glb" } or
 * { "file": …, "scale": …, "yaw": …, "renameSeq": … } (see `PackOps`).
 */
function packMap(): Record<string, string | PackOps> {
  const f = join(src, 'pack-map.json');
  return existsSync(f)
    ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, string | PackOps>)
    : {};
}

function packOps(v: string | PackOps | undefined): PackOps | null {
  return v === undefined ? null : typeof v === 'string' ? { file: v } : v;
}

/** Wraps the scene in a root node with the pack's scale and yaw and renames sequenced nodes. */
export function applyPackOps(doc: Document, ops: PackOps): void {
  const root = doc.getRoot();
  const scene = root.listScenes()[0];
  if (!scene) return;
  if (ops.scale !== undefined || ops.yaw !== undefined) {
    const wrap = doc.createNode('root');
    const k = ops.scale ?? 1;
    wrap.setScale([k, k, k]);
    const h = ((ops.yaw ?? 0) * Math.PI) / 360;
    wrap.setRotation([0, Math.sin(h), 0, Math.cos(h)]);
    for (const c of scene.listChildren()) {
      scene.removeChild(c);
      wrap.addChild(c);
    }
    scene.addChild(wrap);
  }
  for (const [from, to] of Object.entries(ops.renameSeq ?? {})) {
    let i = 0;
    for (const n of root.listNodes()) if (n.getName() === from) n.setName(`${to}_${i++}`);
  }
}

function meshyFile(id: string): string | null {
  const d = join(src, 'meshy', id);
  if (!existsSync(d)) return null;
  const f = readdirSync(d).find((n) => n.endsWith('.glb'));
  return f ? join(d, f) : null;
}

export function resolveSources(): Map<string, { path: string; kind: SourceKind; ops?: PackOps }> {
  const out = new Map<string, { path: string; kind: SourceKind; ops?: PackOps }>();
  const gen = join(src, 'generated');
  const ids = new Set<string>();
  if (existsSync(gen))
    for (const n of readdirSync(gen)) if (n.endsWith('.glb')) ids.add(n.slice(0, -4));
  const packs = packMap();
  for (const id of Object.keys(packs)) ids.add(id);
  const meshyDir = join(src, 'meshy');
  if (existsSync(meshyDir)) for (const id of readdirSync(meshyDir)) ids.add(id);
  for (const id of [...ids].sort()) {
    const ops = packOps(packs[id]);
    const p = ops ? join(src, ops.file) : null;
    if (p && existsSync(p)) out.set(id, { path: p, kind: 'pack', ops: ops! });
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
  await MeshoptSimplifier.ready;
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
    if (s.ops) {
      applyPackOps(doc, s.ops);
      if (s.ops.anims || s.ops.attach || s.ops.team || s.ops.height)
        await composeCharacter(io, doc, src, s.ops);
    }
    const hasTextures = doc.getRoot().listTextures().length > 0;
    const fns = [dedup(), prune(), weld()];
    if (hasTextures && sharp)
      fns.push(
        textureCompress({ encoder: sharp as never, resize: [TEXTURE_MAX_PX, TEXTURE_MAX_PX] }),
      );
    if (s.ops?.simplify) {
      const before = visibleTris(doc);
      const target = triBudget(id) * s.ops.simplify;
      if (before > target)
        fns.push(simplify({ simplifier: MeshoptSimplifier, ratio: target / before, error: 0.05 }));
    }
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
  // Tiling CC0 textures (terrain splat, masonry, wood, roof): webp, full and a Low preset copy.
  const texSrc = join(src, 'textures');
  const textures: Record<string, { file: string; low: string; bytes: number }> = {};
  if (existsSync(texSrc) && sharp) {
    mkdirSync(join(outDir, 'textures'), { recursive: true });
    const sh = sharp as (p: string) => {
      resize(w: number, h: number): { webp(o: object): { toBuffer(): Promise<Buffer> } };
    };
    for (const f of readdirSync(texSrc).filter((n) => n.endsWith('.jpg'))) {
      const name = f.slice(0, -4);
      const hi = await sh(join(texSrc, f))
        .resize(TEXTURE_MAX_PX, TEXTURE_MAX_PX)
        .webp({ quality: 78 })
        .toBuffer();
      const lo = await sh(join(texSrc, f))
        .resize(TEXTURE_LOW_PX, TEXTURE_LOW_PX)
        .webp({ quality: 72 })
        .toBuffer();
      writeFileSync(join(outDir, 'textures', `${name}.webp`), hi);
      writeFileSync(join(outDir, 'textures', `${name}_low.webp`), lo);
      textures[name] = {
        file: `textures/${name}.webp`,
        low: `textures/${name}_low.webp`,
        bytes: hi.byteLength + lo.byteLength,
      };
      total += hi.byteLength + lo.byteLength;
    }
  }
  writeFileSync(
    join(outDir, 'manifest.json'),
    JSON.stringify({ totalBytes: total, models: manifest, textures }, null, 1),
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

/**
 * Character composition for rigged pack models (KayKit Adventurers + Character Animations, CC0):
 * copies the wanted clips from separate animation libraries onto the character (retargeted by
 * bone name, the rigs are identical), attaches weapon props to hand slots, turns chosen meshes
 * into team-coloured trim, renames the body material for the team / skin tint, normalises the
 * height and makes bone names loader-safe (GLTFLoader strips '.' from node names).
 */
import { join } from 'node:path';
import type { Document, Node, NodeIO } from '@gltf-transform/core';
import { copyToDocument, getBounds, unpartition } from '@gltf-transform/functions';

export interface AttachOp {
  /** Bone (joint) name in the pack rig, e.g. `handslot.r`. */
  slot: string;
  /** Prop file inside assets-src. */
  file: string;
  scale?: number;
}

export interface AnimLib {
  file: string;
  /** Our clip name → the pack's clip name. */
  clips: Record<string, string>;
}

export interface ComposeOps {
  /** Target height of the rest pose (m). */
  height?: number;
  attach?: AttachOp[];
  anims?: AnimLib[];
  /** Mesh node names that become flat `team_primary` trim. */
  team?: string[];
  /** Mesh node names removed from the character. */
  hide?: string[];
  /** Base colour multiplier of the body material, RGB 0–1 (e.g. the green troll). */
  tint?: [number, number, number];
}

function nodeByName(doc: Document, name: string): Node | undefined {
  return doc
    .getRoot()
    .listNodes()
    .find((n) => n.getName() === name);
}

/** Copies the named clips from an animation library, bound to the same-named nodes of `doc`. */
async function copyClips(io: NodeIO, doc: Document, base: string, lib: AnimLib): Promise<void> {
  const src = await io.read(join(base, lib.file));
  for (const [ours, theirs] of Object.entries(lib.clips)) {
    const a = src
      .getRoot()
      .listAnimations()
      .find((x) => x.getName() === theirs);
    if (!a) throw new Error(`compose: clip ${theirs} missing in ${lib.file}`);
    const out = doc.createAnimation(ours);
    for (const ch of a.listChannels()) {
      const tgt = ch.getTargetNode();
      const path = ch.getTargetPath();
      const s = ch.getSampler();
      const node = tgt ? nodeByName(doc, tgt.getName()) : undefined;
      if (!node || !s || !path) continue;
      const inp = s.getInput()!;
      const outp = s.getOutput()!;
      const ia = doc
        .createAccessor()
        .setType(inp.getType())
        .setArray(inp.getArray()!.slice() as Float32Array);
      const oa = doc
        .createAccessor()
        .setType(outp.getType())
        .setArray(outp.getArray()!.slice() as Float32Array);
      const smp = doc
        .createAnimationSampler()
        .setInput(ia)
        .setOutput(oa)
        .setInterpolation(s.getInterpolation());
      out.addSampler(smp);
      out.addChannel(
        doc.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(smp),
      );
    }
  }
}

async function attachProp(io: NodeIO, doc: Document, base: string, op: AttachOp): Promise<void> {
  const slot = nodeByName(doc, op.slot);
  if (!slot) throw new Error(`compose: slot ${op.slot} missing`);
  const src = await io.read(join(base, op.file));
  const roots = src.getRoot().listScenes()[0]!.listChildren();
  const map = copyToDocument(doc, src, roots);
  for (const r of roots) {
    const n = map.get(r) as Node;
    if (op.scale) n.setScale([op.scale, op.scale, op.scale]);
    n.setName(`prop_${n.getName()}`);
    slot.addChild(n);
  }
}

export async function composeCharacter(
  io: NodeIO,
  doc: Document,
  base: string,
  ops: ComposeOps,
): Promise<void> {
  const root = doc.getRoot();
  const scene = root.listScenes()[0]!;
  for (const name of ops.hide ?? []) nodeByName(doc, name)?.dispose();
  // Clips present in the character file itself are dropped: only mapped clips are kept.
  for (const a of root.listAnimations()) a.dispose();
  for (const lib of ops.anims ?? []) await copyClips(io, doc, base, lib);
  for (const a of ops.attach ?? []) await attachProp(io, doc, base, a);

  // Body material: tinted by team / skin at runtime ('team_body'); trim meshes: flat team colour.
  for (const m of ops.anims ? root.listMaterials() : []) {
    m.setName('team_body');
    if (ops.tint) m.setBaseColorFactor([...ops.tint, 1]);
  }
  if (ops.team?.length) {
    const team = doc
      .createMaterial('team_primary')
      .setBaseColorFactor([1, 1, 1, 1])
      .setRoughnessFactor(0.8)
      .setMetallicFactor(0);
    for (const name of ops.team) {
      const mesh = nodeByName(doc, name)?.getMesh();
      if (!mesh) throw new Error(`compose: team mesh ${name} missing`);
      for (const p of mesh.listPrimitives()) p.setMaterial(team);
    }
  }

  if (ops.height) {
    const b = getBounds(scene);
    const h = b.max[1] - b.min[1];
    const k = ops.height / h;
    const wrap = doc.createNode('root_fit').setScale([k, k, k]);
    for (const c of scene.listChildren()) {
      scene.removeChild(c);
      wrap.addChild(c);
    }
    scene.addChild(wrap);
  }
  // GLTFLoader sanitises node names ('upperarm.l' → 'upperarml'): use '_' instead.
  for (const n of root.listNodes()) n.setName(n.getName().replace(/\./g, '_'));
  await doc.transform(unpartition());
}

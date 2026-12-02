/** `pnpm assets:generate`: builds every generated model and writes assets-src/generated/<id>.glb. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportGlb } from './generate/lib/export';
import { ALL_MODELS } from './generate/models';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'assets-src', 'generated');
const only = process.argv.slice(2);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let n = 0;
for (const m of ALL_MODELS) {
  if (only.length && !only.some((o) => m.id.includes(o))) continue;
  const built = m.build();
  const buf = await exportGlb(built.root, built.clips ?? []);
  writeFileSync(join(out, `${m.id}.glb`), buf);
  n++;
}
if (!only.length) writeReadme(root);
console.log(`assets:generate wrote ${n} models to ${out}`);

/** assets-src/README.md: the source of every logical asset ID (TECH_PLAN P12-1). */
function writeReadme(repo: string): void {
  const mapFile = join(repo, 'assets-src', 'pack-map.json');
  const packs = existsSync(mapFile)
    ? (JSON.parse(readFileSync(mapFile, 'utf8')) as Record<string, string | { file: string }>)
    : {};
  const rows = ALL_MODELS.map((m) => {
    const pk = packs[m.id];
    const file = typeof pk === 'string' ? pk : pk?.file;
    return file
      ? `| \`${m.id}\` | pack: \`${file}\` | Used instead of the generated model (kept in \`generated/\` as fallback): ${m.note} |`
      : `| \`${m.id}\` | generated | ${m.note} |`;
  }).join('\n');
  const vfx = ['fireRain', 'oil', 'arrowRain', 'meteor', 'charge']
    .map(
      (k) =>
        `| \`area.${k}\` | vfx | Ground disc drawn by the client (no model); effects are P13 |`,
    )
    .join('\n');
  const text = `# assets-src

Raw CC0 packs, Meshy outputs and generated models. Tracked: this file, \`generated/\`, \`pack-map.json\` and the pack files in use with their licences;
the rest of the packs and Meshy downloads stay local (git-ignored). \`pnpm assets:build\` optimizes everything
into \`apps/client/public/assets/\` (committed, so the Worker deploy needs no extra step).

## Source priority per ID: pack → Meshy → generated

1. **Pack:** list the file in \`assets-src/pack-map.json\` (\`{ "unit.swordsman": "kaykit/Knight.glb" }\`, paths relative to \`assets-src/\`).
2. **Meshy:** \`assets-src/meshy/<asset-id>/*.glb\`.
3. **Generated:** \`assets-src/generated/<asset-id>.glb\`, written by \`pnpm assets:generate\` from \`tools/assets/generate/\`.

Drop a pack in and rerun \`pnpm assets:build\`; the manifest (\`public/assets/manifest.json\`) records the chosen source per ID.

## Procurement status (P12-1, retried 2026-12-01 with open internet access)

- **Kenney Castle Kit** (CC0, \`License.txt\` checked) from OpenGameArt (kenney.nl itself answers 403): \`kenney-castle-kit/\` holds the three siege machines used. Mapped: \`unit.ram\`, \`unit.catapult\`, \`unit.siegeTower\` (scaled ×2 / ×2.2 / ×3.4, yaw +90° so the front is +Z, wheel and log nodes renamed by \`renameSeq\`; no team material slots, so the client draws a team-coloured ring). **Not used:** wall, gate, tower, bridge and stairs pieces: they are 1 m modules without damage stages or rubble and would need non-uniform stretching, so the generated 4 m segments with 3 stages + rubble stay (aligned with the sim grid).
- **Kenney Nature Kit 2.1** (CC0, checked), OpenGameArt: \`kenney-nature-kit/\`. Mapped: \`env.tree_pine\` ← tree_pineTallA, \`env.tree_oak\` ← tree_oak, \`env.tree_birch\` ← tree_default, \`env.rock_a/b/c\` ← stone_largeA / stone_tallB / stone_largeC (the kit's rock_* models have grass tops). \`env.torch\` stays generated (no torch model in the kit).
- **KayKit Adventurers 2.0 FREE** (CC0, \`License.txt\` checked) from itch.io: \`kaykit-adventurers/\` (untracked except the licence). **Not used:** its rig (\`Rig_Medium\`: hips, upperarm.l, handslot.l, …) is not \`humanoid_v1\`, and the free animation files only have idle, walk, run, hit, death and jump clips: there are no attack, cast, block, climb or carry clips that the game needs. The 4 heroes and the soldiers keep the generated \`humanoid_v1\` models.
- **Quaternius:** the downloadable packs (itch.io) are under the "Quaternius Asset License v1.0", which is **not CC0** (no redistribution as assets), so they were deleted and not used; the free Bestiary kit has only an imp and a puglin (no troll). The troll stays generated.
- **Meshy:** retried 2026-12-02: login OK (185 credits) but task creation returns 402 \`plan_upgrade_required\` (free plan). No task IDs, 0 credits spent. See \`docs/DECISIONS.md\`.
- **Generated (§14.3):** every other ID below.

| Asset ID | Source | Description |
|---|---|---|
${rows}
${vfx}
`;
  writeFileSync(join(repo, 'assets-src', 'README.md'), text);
}

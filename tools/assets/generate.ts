/** `pnpm assets:generate`: builds every generated model and writes assets-src/generated/<id>.glb. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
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
  const rows = ALL_MODELS.map((m) => `| \`${m.id}\` | generated | ${m.note} |`).join('\n');
  const vfx = ['fireRain', 'oil', 'arrowRain', 'meteor', 'charge']
    .map(
      (k) =>
        `| \`area.${k}\` | vfx | Ground disc drawn by the client (no model); effects are P13 |`,
    )
    .join('\n');
  const text = `# assets-src

Raw CC0 packs, Meshy outputs and generated models. Only this file and \`generated/\` are tracked;
packs and Meshy downloads stay local (git-ignored). \`pnpm assets:build\` optimizes everything
into \`apps/client/public/assets/\` (committed, so the Worker deploy needs no extra step).

## Source priority per ID: pack → Meshy → generated

1. **Pack:** list the file in \`assets-src/pack-map.json\` (\`{ "unit.swordsman": "kaykit/Knight.glb" }\`, paths relative to \`assets-src/\`).
2. **Meshy:** \`assets-src/meshy/<asset-id>/*.glb\`.
3. **Generated:** \`assets-src/generated/<asset-id>.glb\`, written by \`pnpm assets:generate\` from \`tools/assets/generate/\`.

Drop a pack in and rerun \`pnpm assets:build\`; the manifest (\`public/assets/manifest.json\`) records the chosen source per ID.

## Procurement status (P12-1, 2026-12-01)

- **CC0 packs:** none could be downloaded. kenney.nl, itch.io, quaternius.com and opengameart.org are
  blocked by the session network policy (proxy answered 403 / no tunnel); no pack was present in \`assets-src/\`.
- **Meshy:** the CLI starts (\`meshy-cli@0.4.0\`) but \`api.meshy.ai\` is blocked by the same policy (device login:
  "Network error contacting device authorization endpoint", proxy 403). Meshy is unavailable; no credits were
  requested or spent, no approval was asked.
- **Generated (§14.3):** all ${ALL_MODELS.length} model IDs below. Task IDs of Meshy models would be listed here.

| Asset ID | Source | Description |
|---|---|---|
${rows}
${vfx}
`;
  writeFileSync(join(repo, 'assets-src', 'README.md'), text);
}

# assets-src

Raw CC0 packs, Meshy outputs and generated models. Tracked: this file, `generated/`, `pack-map.json` and the pack files in use with their licences;
the rest of the packs and Meshy downloads stay local (git-ignored). `pnpm assets:build` optimizes everything
into `apps/client/public/assets/` (committed, so the Worker deploy needs no extra step).

## Source priority per ID: pack → Meshy → generated

1. **Pack:** list the file in `assets-src/pack-map.json` (`{ "unit.swordsman": "kaykit/Knight.glb" }`, paths relative to `assets-src/`).
2. **Meshy:** `assets-src/meshy/<asset-id>/*.glb`.
3. **Generated:** `assets-src/generated/<asset-id>.glb`, written by `pnpm assets:generate` from `tools/assets/generate/`.

Drop a pack in and rerun `pnpm assets:build`; the manifest (`public/assets/manifest.json`) records the chosen source per ID.

## Procurement status (P12-1, retried 2026-12-01 with open internet access)

- **Kenney Castle Kit** (CC0, `License.txt` checked) from OpenGameArt (kenney.nl itself answers 403): `kenney-castle-kit/` holds the three siege machines used. Mapped: `unit.ram`, `unit.catapult`, `unit.siegeTower` (scaled ×2 / ×2.2 / ×3.4, yaw +90° so the front is +Z, wheel and log nodes renamed by `renameSeq`; no team material slots, so the client draws a team-coloured ring). **Not used:** wall, gate, tower, bridge and stairs pieces: they are 1 m modules without damage stages or rubble and would need non-uniform stretching, so the generated 4 m segments with 3 stages + rubble stay (aligned with the sim grid).
- **Kenney Nature Kit 2.1** (CC0, checked), OpenGameArt: `kenney-nature-kit/`. Mapped: `env.tree_pine` ← tree_pineTallA, `env.tree_oak` ← tree_oak, `env.tree_birch` ← tree_default, `env.rock_a/b/c` ← stone_largeA / stone_tallB / stone_largeC (the kit's rock_* models have grass tops). `env.torch` stays generated (no torch model in the kit).
- **Visual upgrade (2026-12-02):** `kaykit/` holds KayKit Adventurers 2.0 characters + weapons and Character Animations 1.1 clips (CC0, `kaykit/License.txt`), fetched from the mirror https://github.com/GeorgeQLe/assets-kaykit-3d-characters (itch.io needs a browser download). `tools/assets/compose.ts` copies the mapped clips onto each character, attaches weapons to `handslot.*`, makes capes / hats / backpacks `team_primary` trim and the body `team_body` (team tint), normalises height and renames bones (`.` → `_`). Clips without a pack equivalent: `climb` is authored in code (walk + raised arms, `HumanoidRig.climbOverlay`), `carry` = Walking_C with a ladder prop added by the client. Mapping per ID is in `pack-map.json`. Textures: `textures/` (ambientCG, CC0, 1K JPG) → `public/assets/textures/*.webp` (1024 px) and `*_low.webp` (512 px, Low preset). KayKit Dungeon `torch_lit` was tried for `env.torch` and rejected (hand torch, reads as a brazier at 2 m). Castle walls, gates, towers, keep, bridge and stairs stay generated and get world-space stone / plank / roof texture detail.
- **KayKit Adventurers 2.0 FREE** (superseded by the line above) (CC0, `License.txt` checked) from itch.io: `kaykit-adventurers/` (untracked except the licence). **Not used:** its rig (`Rig_Medium`: hips, upperarm.l, handslot.l, …) is not `humanoid_v1`, and the free animation files only have idle, walk, run, hit, death and jump clips: there are no attack, cast, block, climb or carry clips that the game needs. The 4 heroes and the soldiers keep the generated `humanoid_v1` models.
- **Quaternius:** the downloadable packs (itch.io) are under the "Quaternius Asset License v1.0", which is **not CC0** (no redistribution as assets), so they were deleted and not used; the free Bestiary kit has only an imp and a puglin (no troll). The troll stays generated.
- **Meshy:** retried 2026-12-02: login OK (185 credits) but task creation returns 402 `plan_upgrade_required` (free plan). No task IDs, 0 credits spent. See `docs/DECISIONS.md`.
- **Generated (§14.3):** every other ID below.

| Asset ID | Source | Description |
|---|---|---|
| `hero.knight` | generated | Knight: full plate, great helm with plume, greatsword, kite shield, cape |
| `hero.archer` | generated | Archer (ranger): green hooded cloak, longbow, quiver, bracers |
| `hero.mage` | generated | Mage: purple robe with glowing runes, pointed hat, crystal staff |
| `hero.thief` | generated | Thief (rogue): dark hooded cloak, face mask, twin daggers, belt pouches |
| `unit.swordsman` | generated | Attacker infantry: mail coat, nasal helm, arming sword and round shield |
| `unit.shieldbearer` | generated | Attacker tank: tower shield, kettle helm, short mace |
| `unit.archer` | generated | Attacker archer: green hood, longbow, quiver |
| `unit.ladderBearer` | generated | Attacker support: carries a 3 m ladder on the shoulders, bandana |
| `unit.sapper` | generated | Attacker sapper: mining helm with lamp, shovel, satchel |
| `unit.sniper` | generated | Attacker sniper: hooded ghillie cloak, long heavy bow |
| `unit.troll` | generated | Attacker monster: 3.2 m hunched green brute with a tree-trunk club |
| `unit.footman` | generated | Defender guard: nasal helm, tabard, sword and round shield |
| `unit.crossbowman` | generated | Defender guard: kettle helm, crossbow held forward |
| `unit.priest` | generated | Defender support: long white robe, mitre, swinging censer |
| `unit.ram` | pack: `kenney-castle-kit/siege-ram.glb` | Used instead of the generated model (kept in `generated/` as fallback): Battering ram: roofed frame with team-coloured roof, swinging iron-capped log (node ram_log), 4 wheels |
| `unit.catapult` | pack: `kenney-castle-kit/siege-catapult.glb` | Used instead of the generated model (kept in `generated/` as fallback): Catapult: timber frame, throwing arm with basket (node arm), counterweight, 4 wheels |
| `unit.siegeTower` | pack: `kenney-castle-kit/siege-tower.glb` | Used instead of the generated model (kept in `generated/` as fallback): Siege tower: 9 m wooden tower with plank walls, arrow slits, drop ramp (node ramp), banner, 4 wheels |
| `struct.map_wall` | generated | Map wall segment 4×1.5×8 m: stone blocks, crenels, team coping, 3 damage stages + rubble |
| `struct.map_wall_weak` | generated | Weak west wall: warmer cracked stone, ragged top, 3 stages + rubble |
| `struct.map_inner_wall` | generated | Inner keep wall: dark stone, 3 stages + rubble |
| `struct.map_gate` | generated | Outer gate segment: arched stone wall with iron-banded double door (door_closed / door_open nodes) |
| `struct.map_inner_gate` | generated | Inner gate segment: dark stone with a reinforced wooden door |
| `struct.stoneWall` | generated | Defender stone wall 2×1×4 m (3 damage stages + rubble) |
| `struct.woodWall` | generated | Defender wood wall 2×1×3 m: palisade of pointed logs with binding |
| `struct.gate` | generated | Defender wooden gate 4×1×4 m: stone posts, iron-banded doors (door_closed / door_open nodes) |
| `struct.reinforcementGate` | generated | Reinforcement gate 4×4×4 m: stone gatehouse with iron portcullis (portcullis_down / portcullis_up nodes) |
| `struct.arrowTower` | generated | Arrow tower 3×3×8 m: round stone tower, crenellated platform, slits, team banner |
| `struct.ballista` | generated | Ballista tower 3×3×6 m: timber frame, platform, aimable ballista (node ballista_head) |
| `struct.magicTower` | generated | Magic tower 3×3×8 m: purple stone tower, rune bands, spire, floating crystal (node orb) |
| `struct.listeningPost` | generated | Listening post 2×2×4 m: stilted wooden hut with a big horn (ear trumpet) and lantern |
| `struct.spikes` | generated | Spike trap 2×2 m: timber frame with 16 steel spikes |
| `struct.burningOil` | generated | Burning oil trap 1×1 m: iron cauldron on a tripod with glowing oil |
| `struct.iceRune` | generated | Ice rune trap 2×2 m: carved stone disc with glowing blue runes and ice crystals |
| `struct.trapdoor` | generated | Trapdoor trap 2×2 m: ground-level plank door with iron ring in a stone frame (node door) |
| `struct.ladder` | generated | Siege ladder 9.5 m: two rails, 24 rungs, iron hooks and team-colour top cloth |
| `struct.core` | generated | Core crystal 4×4 m: stepped stone dais with runes, floating crystal (node crystal) and shards |
| `castle.bastion` | generated | Corner bastion 8×8×10 m: round-cornered stone block with crenels, corner turrets and a team flag |
| `castle.bridge` | generated | Bridge 6×2×1 m: timber plank deck on stone abutments with rope rails |
| `castle.keep_tower` | generated | Inner keep tower 5×5×14 m: square stone tower, crenels, pointed team-colour roof |
| `castle.keep_wall` | generated | Inner keep wall 6×2×6 m: thick stone wall with crenels and a walkway |
| `castle.stairs` | generated | Stairs 3×4×4 m: stone steps up to the wall-walk with a side parapet |
| `env.tree_pine` | pack: `kenney-nature-kit/tree_pineTallA.glb` | Used instead of the generated model (kept in `generated/` as fallback): Pine: tapered trunk and 4 stacked cones |
| `env.tree_oak` | pack: `kenney-nature-kit/tree_oak.glb` | Used instead of the generated model (kept in `generated/` as fallback): Oak: thick trunk with forked limbs and a lumpy canopy |
| `env.tree_birch` | pack: `kenney-nature-kit/tree_default.glb` | Used instead of the generated model (kept in `generated/` as fallback): Birch: white trunk with dark bands and a light, narrow canopy |
| `env.rock_a` | pack: `kenney-nature-kit/stone_largeA.glb` | Used instead of the generated model (kept in `generated/` as fallback): Rock variant 1: faceted boulder |
| `env.rock_b` | pack: `kenney-nature-kit/stone_tallB.glb` | Used instead of the generated model (kept in `generated/` as fallback): Rock variant 2: faceted boulder |
| `env.rock_c` | pack: `kenney-nature-kit/stone_largeC.glb` | Used instead of the generated model (kept in `generated/` as fallback): Rock variant 3: faceted boulder cluster |
| `env.torch` | generated | Standing torch 2 m: wooden pole, iron cup, glowing flame |
| `proj.arrow` | generated | Arrow 0.9 m: shaft, steel head, fletching (points along +Z) |
| `proj.bolt` | generated | Ballista bolt 1.5 m: thick shaft, iron head, vanes (points along +Z) |
| `proj.stone` | generated | Catapult boulder 0.9 m: rough grey stone |
| `proj.magic` | generated | Magic bolt 0.6 m: glowing orb with a trailing shard tail (points along +Z) |
| `area.fireRain` | vfx | Ground disc drawn by the client (no model); effects are P13 |
| `area.oil` | vfx | Ground disc drawn by the client (no model); effects are P13 |
| `area.arrowRain` | vfx | Ground disc drawn by the client (no model); effects are P13 |
| `area.meteor` | vfx | Ground disc drawn by the client (no model); effects are P13 |
| `area.charge` | vfx | Ground disc drawn by the client (no model); effects are P13 |

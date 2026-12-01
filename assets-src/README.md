# assets-src

Raw CC0 packs, Meshy outputs and generated models. Only this file and `generated/` are tracked;
packs and Meshy downloads stay local (git-ignored). `pnpm assets:build` optimizes everything
into `apps/client/public/assets/` (committed, so the Worker deploy needs no extra step).

## Source priority per ID: pack → Meshy → generated

1. **Pack:** list the file in `assets-src/pack-map.json` (`{ "unit.swordsman": "kaykit/Knight.glb" }`, paths relative to `assets-src/`).
2. **Meshy:** `assets-src/meshy/<asset-id>/*.glb`.
3. **Generated:** `assets-src/generated/<asset-id>.glb`, written by `pnpm assets:generate` from `tools/assets/generate/`.

Drop a pack in and rerun `pnpm assets:build`; the manifest (`public/assets/manifest.json`) records the chosen source per ID.

## Procurement status (P12-1, 2026-12-01)

- **CC0 packs:** none could be downloaded. kenney.nl, itch.io, quaternius.com and opengameart.org are
  blocked by the session network policy (proxy answered 403 / no tunnel); no pack was present in `assets-src/`.
- **Meshy:** the CLI starts (`meshy-cli@0.4.0`) but `api.meshy.ai` is blocked by the same policy (device login:
  "Network error contacting device authorization endpoint", proxy 403). Meshy is unavailable; no credits were
  requested or spent, no approval was asked.
- **Generated (§14.3):** all 52 model IDs below. Task IDs of Meshy models would be listed here.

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
| `unit.ram` | generated | Battering ram: roofed frame with team-coloured roof, swinging iron-capped log (node ram_log), 4 wheels |
| `unit.catapult` | generated | Catapult: timber frame, throwing arm with basket (node arm), counterweight, 4 wheels |
| `unit.siegeTower` | generated | Siege tower: 9 m wooden tower with plank walls, arrow slits, drop ramp (node ramp), banner, 4 wheels |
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
| `env.tree_pine` | generated | Pine: tapered trunk and 4 stacked cones |
| `env.tree_oak` | generated | Oak: thick trunk with forked limbs and a lumpy canopy |
| `env.tree_birch` | generated | Birch: white trunk with dark bands and a light, narrow canopy |
| `env.rock_a` | generated | Rock variant 1: faceted boulder |
| `env.rock_b` | generated | Rock variant 2: faceted boulder |
| `env.rock_c` | generated | Rock variant 3: faceted boulder cluster |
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

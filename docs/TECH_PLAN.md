# SIEGE — Technical Implementation Plan

> **Audience:** the AI agent (Claude Code) that builds SIEGE.
> **Source of truth for gameplay:** `docs/SIEGE_game_design.md` (the Czech design document). This plan turns it into concrete technology, data and work packages. Where this plan gives a number, use it; numbers live in one balance config so they can be tuned later without code changes.
> **Rule:** Do not change the game idea. If something in the design doc and this plan conflict, this plan wins (it contains the agreed clarifications, listed in §18). If something is truly missing, choose the simplest option consistent with both documents, implement it, and record it in `docs/DECISIONS.md`. Do **not** stop work to ask. The only exception is approving paid Meshy credits (§14.4).

---

## 0. How to work with this plan

### 0.1 Session model
- The work is split into **17 phases (P0–P16)**, §17. **One phase = one chat session.** Do not start the next phase in the same chat.
- All work happens directly on the **`main` branch**. No feature branches, no PRs, no merges.
- At the **start** of every session:
  1. Read `CLAUDE.md`, this file (`docs/TECH_PLAN.md`), `docs/PROGRESS.md`, `docs/DECISIONS.md`.
  2. Run `pnpm install && pnpm check` (§0.3). If it fails, fix that first, before you start the new phase.
  3. Open the phase section in §17 and work through its requirements in order.
- At the **end** of every session:
  1. Run `pnpm check`. It must pass.
  2. Tick off the finished requirements in `docs/PROGRESS.md`, add a 3–10 line summary, and list known issues. A requirement may be ticked only when every DoD bullet for it is met.
  3. Commit to `main` with the message `P<n>: <phase title>`. Make smaller commits during the session after each requirement (`P<n> <REQ-ID>: <summary>`).
- If a phase is too large for one session, stop at a requirement boundary, commit, and record `IN PROGRESS – next: <REQ-ID>` in `PROGRESS.md`. The next session continues the same phase.

### 0.2 Global Definition of Done (applies to every requirement)
1. TypeScript strict mode, no `any` except in `*.d.ts` shims. `pnpm typecheck` passes.
2. `pnpm lint` passes (ESLint + Prettier).
3. `pnpm test` passes. New simulation logic has unit tests.
4. `pnpm build` passes for the client and server.
5. No balance number is hard-coded outside `packages/shared/src/balance/`. Gameplay code reads every value from there.
6. No console errors when the client loads (verified by the Playwright smoke test from P6 on).

### 0.3 Standard scripts (root `package.json`)
| Script | Does |
|---|---|
| `pnpm dev` | runs client (Vite, port 5173) + server (`wrangler dev`, port 8787) concurrently |
| `pnpm dev:client` | client only (uses Local Sim Source, §11.2) |
| `pnpm typecheck` | `tsc -b` across workspaces |
| `pnpm lint` | ESLint + Prettier check |
| `pnpm test` | Vitest across workspaces |
| `pnpm e2e` | Playwright smoke tests |
| `pnpm build` | builds client into `apps/client/dist`, bundles the Worker |
| `pnpm check` | typecheck + lint + test + build |
| `pnpm sim:match` | headless bot-vs-bot match, prints a round log |
| `pnpm sim:balance` | headless balance batch, §15.3 |
| `pnpm deploy` | `wrangler deploy` (Worker + static client assets) |
| `pnpm db:push` | `supabase db push` (migrations) |


### 0.4 Plugins and skills
The user has installed the Claude Code plugins below.

- **Before starting a phase,** load the skills listed for that phase (Skill tool) and use the plugin tools where they fit.
- **If a plugin or its tools are not present in the session,** continue without it and do not block.
- **Plugins never override this plan.** They are guidance and tooling: the architecture, numbers and DoDs here still decide.

| Plugin | Skills / tools | Use in phases | What for |
|---|---|---|---|
| **Cloudflare** | `cloudflare:durable-objects`, `cloudflare:wrangler`, `cloudflare:workers-best-practices`, `cloudflare:workers-development`, `cloudflare:workers-profiling`, `cloudflare:cloudflare-app-bootstrap`; Cloudflare MCP server | P0, P9, P10, P16 | DO class setup and migrations in `wrangler.toml`, WebSocket handling in DOs, local dev and debugging (`wrangler dev`, local traces), deploy, secrets, and **CPU profiling of `MatchDO`** (the tick-time DoDs in P9-2 and P16-2) |
| **Supabase** | `supabase:supabase`, `supabase:supabase-postgres-best-practices`; Supabase MCP server | P10, P11, P16 | migrations, RLS policies and their tests, `record_match` function, auth (e-mail + Google), JWT verification from the Worker, checking security/performance advisors after each migration. Load `supabase-postgres-best-practices` **before** writing any SQL |
| **Playwright** | Playwright MCP server (browser control, screenshots) | P6–P8, P12–P15 (and any phase with UI) | open the running game (`pnpm dev`), click through flows, take screenshots and verify the result visually during development. The repo's own Playwright tests (§15.4) remain the DoD; the MCP is for interactive checking |
| **parallax-threejs** | `parallax-threejs:init`, `:checkpoint`, `:diff`, `:memcheck`, `:sweep`, `:sync-view`; agents `visual-debugger`, `shader-reviewer` | P6, P11 (cosmetic tints), P12, P13, P16 | run `parallax-threejs:init` once in P6. Use `checkpoint`/`diff` around visual changes, `visual-debugger` when the scene looks wrong, `shader-reviewer` after writing GLSL (fog of war, terrain splat, team tint), and `memcheck` at the end of P12, P13 and P16 (no undisposed geometries, materials or textures after 3 consecutive matches) |
| **Meshy** | `meshy-3d-agent:meshy-3d-generation` | P12 | AI-generated models, rigging and animation per §14.4 (paid credits; approval rule in §14.4) |

**Phase additions from the plugins** (on top of each phase's DoD):
- **P6:** Parallax is initialised in the repo (`parallax-threejs:init`); the overview camera is saved as a named view (`sync-view`).
- **P9-2 / P16-2:** the MatchDO tick time is verified with `cloudflare:workers-profiling` on the deployed Worker, and the result is recorded in `PROGRESS.md`.
- **P10-1:** after the migrations, the Supabase security and performance advisors show no errors (warnings must be listed in `DECISIONS.md` with a reason).
- **P12, P13, P16:** `parallax-threejs:memcheck` after 3 consecutive local bot matches reports no leaks.

---

## 1. Technology decisions (final)

| Area | Decision |
|---|---|
| Platform | Web browser on desktop PC (Chrome/Edge/Firefox latest). Mouse and keyboard only. On touch devices or screens narrower than 1280 px, show the message "SIEGE requires a PC with mouse and keyboard" |
| Language | TypeScript 5.x, strict, ES2022 modules |
| Monorepo | pnpm workspaces |
| 3D rendering | Three.js (latest r17x) |
| Client physics (cosmetic only) | `@dimforge/rapier3d-compat` used **only on the client** for ragdolls and wall debris |
| UI (menus, HUD) | React 18 + Zustand, rendered as a DOM overlay above the Three.js canvas |
| Bundler | Vite |
| Game server | Cloudflare Workers + Durable Objects (`MatchDO`, `MatchmakerDO`). The same Worker serves the client static assets (Workers Static Assets) |
| Wire format | WebSocket, every message encoded with `msgpackr` |
| Database / Auth | Supabase (Postgres + Supabase Auth: e-mail+password and Google OAuth) |
| Simulation | Custom, authoritative, fixed-step TypeScript simulation in `packages/sim`. It runs inside `MatchDO`, inside the browser (dev Local Sim Source and tutorial), and in Node (tests, balance). It never imports Three.js, the DOM or Cloudflare APIs |
| Tests | Vitest (unit/sim), Playwright (e2e smoke) |
| 3D assets | Source order per asset: 1) CC0 packs, 2) **Meshy** AI generation via the Meshy plugin/CLI (§14.4), 3) **models generated by the agent in code** (§14.3). The agent never waits for the user to supply assets. Until P12, every visual uses simple placeholders through `AssetRegistry` |
| Audio | Web Audio via Three.js `AudioListener`/`PositionalAudio`; CC0 sounds (§14) |
| Hosting | Cloudflare Workers **Paid plan** (required for Durable Object CPU limits). `wrangler.toml` sets `[limits] cpu_ms = 300000` |

---

## 2. Architecture overview

```
 Browser (apps/client)                         Cloudflare Worker (apps/server)
 ┌──────────────────────────────┐   WSS      ┌───────────────────────────────┐
 │ React UI overlay (menus, HUD)│◄──────────►│ fetch(): /api/*, /ws/*        │
 │ Three.js renderer            │            │  ├─ MatchmakerDO (singleton)  │
 │ Input / camera / hero FP     │            │  └─ MatchDO (one per match)   │
 │ GameSource interface:        │            │       runs packages/sim @20 Hz│
 │  ├─ NetworkSource (online)   │            │       runs BotPlayer(s)       │
 │  └─ LocalSimSource (dev,     │            │       filters fog per player  │
 │     tutorial)                │            └──────────────┬────────────────┘
 │ Rapier (ragdolls, debris)    │                           │ service-role REST
 └──────────────┬───────────────┘                           ▼
                │ supabase-js (auth, profile, leaderboard)  Supabase
                └──────────────────────────────────────────► (Auth, Postgres, RLS)
```

- **Authority:** the server (`MatchDO`) is authoritative over everything gameplay-related. Clients send *commands* (commander) and *inputs* (hero); the server validates them and broadcasts per-player filtered snapshots.
- **Bot:** a `BotPlayer` runs inside `MatchDO` and uses the same command API and the same fog-filtered view as a human. It never reads hidden state.
- **Persistence:** only the Worker writes match results, ELO, stats, XP and unlocks, using the Supabase service-role key. Clients can read public data and their own rows, and can change only their nickname and their equipped cosmetics.

---

## 3. Repository layout

```
/
├─ CLAUDE.md                     # short rules for the agent (content in §16)
├─ package.json  pnpm-workspace.yaml  tsconfig.base.json  .eslintrc.cjs  .prettierrc
├─ docs/
│  ├─ SIEGE_game_design.md       # design doc (copy of the user's file, unchanged)
│  ├─ TECH_PLAN.md               # this file
│  ├─ PROGRESS.md                # phase checklist + session notes
│  ├─ DECISIONS.md               # any decision taken during implementation
│  └─ CREDITS.md                 # asset/sound licenses
├─ packages/
│  ├─ shared/                    # types, constants, balance, map data, protocol, catalog
│  │  └─ src/{balance,maps,protocol,catalog,types,math,rng}.ts|/
│  └─ sim/                       # authoritative simulation (pure TS)
│     └─ src/{world,nav,units,structures,combat,economy,waves,tunnel,heroes,
│             abilities,fog,round,match,bot,commands,snapshot}/
├─ apps/
│  ├─ client/                    # Vite + Three.js + React
│  │  ├─ public/assets/          # optimized GLB, textures, audio (P12+)
│  │  └─ src/{app,ui,render,input,camera,hero,net,local,assets,audio,fx,physics}/
│  └─ server/                    # Cloudflare Worker
│     ├─ wrangler.toml
│     └─ src/{index.ts,matchDO.ts,matchmakerDO.ts,auth.ts,db.ts,elo.ts,progression.ts}
├─ supabase/
│  ├─ migrations/*.sql
│  └─ seed.sql                   # cosmetics catalog, challenge pool, season 1
├─ tools/
│  ├─ sim-match.ts  sim-balance.ts
│  └─ assets/                    # asset conversion scripts (gltf-transform)
├─ assets-src/                   # raw downloaded CC0 packs (git-ignored except README)
└─ e2e/                          # Playwright tests
```

---

## 4. Conventions

- **Units:** meters, seconds, radians. Gold is an integer. HP is a float, shown rounded.
- **Coordinates:** right-handed and Y-up (Three.js). Map plane is X/Z. **+X = east, +Z = south.** The map spans `x ∈ [0,256]`, `z ∈ [0,256]`.
- **Nav grid:** cell size 1 m, 256×256 cells per layer, 2 layers (§5.3).
- **Simulation tick:** fixed `TICK_DT = 0.05 s` (20 Hz). Hero movement substeps at 60 Hz (§7.1).
- **Determinism:** seeded RNG (`mulberry32`) per match and no `Math.random()` in `sim`. Identical seed and commands give an identical result in Node (required for tests). Cross-machine determinism is not required.
- **IDs:** entity IDs are `uint32` and increase per match. They are never reused within a match.
- **Sides:** `ATT` (attacker) and `DEF` (defender). Players are `P0`/`P1`; the side of each player per round comes from §5.11.
- **Team colors on screen:** **always relative to the viewer**: own side blue (`#3d7bff`), enemy red (`#e23b3b`). Cosmetic army colors (§13) affect only trims, banners and capes.

---

## 5. Simulation specification (`packages/sim`)

### 5.1 World state
`World` contains: `tick`, `phase` (§5.11), `rng`, `entities: Map<id, Entity>`, `nav` (§5.3), `fog` (§5.10), `economy[2]`, `waves`, `tunnels`, `pendingEvents[]`, `roundStats`.

Entity kinds: `Unit` (soldiers, guards, siege machines, troll), `Hero`, `Structure` (map walls, gates, core, built walls, towers, traps, reinforcement gate, ladders), `Projectile`, `AreaEffect` (fire rain, arrow rain, meteor, ice blast, oil, smoke).

Every entity has `id, kind, type, side, pos{x,y,z}, rot (yaw), hp, maxHp, layer (0|1), flags`. Unit/Hero additionally have `vel, target, order, status effects[]`.

**Public API (used by server, bot, client local source, tests):**
```ts
createMatch(cfg: MatchConfig): Match            // seed, players, firstAttacker, mapId
match.applyCommand(playerIdx, cmd: Command): CommandResult   // validated
match.applyHeroInputs(playerIdx, inputs: HeroInput[]): void
match.step(): void                                 // advances one 50 ms tick
match.viewFor(playerIdx): PlayerView               // fog-filtered state
match.drainEvents(): SimEvent[]
```

> **2026-12-11:** ladders, the ladder bearer, the siege tower and the Great Workshop were removed and the attacker has a build belt around the forest (`Zone.ATT_BELT`); see DECISIONS 2026-12-11. Ladder, siege-tower and Great Workshop text below is historical.

### 5.2 Map: "Black Forest Castle" (`packages/shared/src/maps/blackforest.ts`)
The map is **data** written as code. Geometry used by the simulation:

| Element | Definition |
|---|---|
| Terrain | heightfield 257×257 vertices. Flat at y=0 except: hill centred (200,72), radius 18, height 10 (smoothstep); moat y=−2 |
| Castle centre | C = (112,128) |
| Outer wall | axis-aligned square x 72–152, z 88–168, 2 m thick, 8 m high, wall-walk at y=8 (layer 1). Split into **4 m segments**, each a separate `Structure` (`map_wall`) |
| West wall (weak) | the 10 segments on x=72 with z 108–148: type `map_wall_weak` |
| Corner bastions | 6×6 m wall-walk platforms at the four corners (part of the outer wall; buildable) |
| Main gate | east wall at x=152, z 124–132 (8 m wide, replaces 2 segment slots), type `map_gate` |
| Bridge | x 152–158, z 124–132 over the moat; normal speed |
| Moat | every ground cell 0–6 m outside the outer wall except the bridge. Speed ×0.4. Not buildable |
| Inner keep wall | square x 100–124, z 116–140, 10 m high, no wall-walk, 4 m segments, type `map_inner_wall` |
| Inner gate | x=124, z 124–132 (replaces 2 segment slots), type `map_inner_gate` |
| Core (Heart of the Castle) | cylinder r=2 at (112,128), type `core` |
| Cellar exit (tunnel end) | random per round from `tunnelExits` (6 cells inside the keep, 2026-12-12); never shown on the map |
| Stairs (layer 0 ↔ 1 links) | inner side of outer wall at (76,92), (148,92), (76,164), (148,164), (148,120), (148,136) |
| Attacker deploy zone | x 228–252, z 96–160. Attacker hero spawn (240,128) |
| Defender hero spawn | (112,122) |
| Forest | every cell with distance from C > 84 m, except route corridors (8 m wide around route polylines) and the deploy zone. Passable, speed ×0.75. Trees are visual only |
| Routes (waypoint polylines, ground) | **R1 Main Gate:** (232,128)→(164,128). **R2 West Wall:** (232,112)→(196,56)→(112,44)→(52,64)→(50,128)→(62,128). **R3 Tunnel (surface part):** (236,150)→(196,212)→(140,232) = tunnel entrance |
| Tunnel path | polyline (140,232)→(124,190)→(106,134); length is computed (≈102 m) |
| Build zones | **Z_WALL:** all layer-1 cells of the outer wall and bastions. **Z_FOREGATE:** ground x 159–174, z 110–146. **Z_COURTYARD:** ground inside the outer wall, excluding the keep footprint +2 m and stair cells. **Z_CORE:** ground x 102–122, z 118–138 excluding cells within 3.5 m of the core |

Allowed structure types per zone:

| Zone | Allowed |
|---|---|
| Z_WALL | arrow tower, ballista, magic tower, listening post, burning oil |
| Z_FOREGATE, Z_COURTYARD, Z_CORE | arrow tower, ballista, magic tower, listening post, spikes, ice rune, trapdoor, wood wall, stone wall, gate, reinforcement gate (not in Z_CORE) |

A placement is valid when every footprint cell is in an allowed zone and free of structures and units, and the placement does not block a stair cell or the cellar exit.

### 5.3 Navigation
- Two layers of `Uint8` cost grids, 256×256:
  - layer 0 = ground
  - layer 1 = wall-walk; it exists only over outer wall cells and bastions
- Cell flags: `blocked`, `structureId` (blocking structure), `moat`, `forest`, `zoneMask`.
- **Links:** directed edges between `(layer0 cell) ↔ (layer1 cell)`: stairs (permanent, both sides may use them), ladders (created by ladder bearers, §5.6) and siege-tower ramps (§5.6). Ladders and ramps are **attacker-usable only**, for climbing up and down, and are capacity-limited (§6).
- **Attacker core flow field (`FF_ATT_CORE`):** Dijkstra from the core over both layers and their links. Cost of a cell blocked by a destructible enemy structure = `1 + structure.hp / 150` (units path through cheap walls by breaking them). Indestructible blocked cells have infinite cost. Moat cells cost ×2.5, forest cells ×1.3.
- **Defender flow fields:** per-order A* (8-neighbour, octile heuristic) on both layers. Defender units treat their own gates as open.
- **Recompute:** `FF_ATT_CORE` is recomputed when a structure is created, destroyed or opened, or when a link is added or removed. Recomputes are throttled to at most one per 5 ticks. Budget: ≤ 8 ms for a full recompute in Node.
- **Steering:** units follow the flow field (or route polyline, §5.7). Separation uses a uniform spatial hash with a 4 m cell. Radii: infantry 0.45 m, troll 1.2 m, ram 1.6 m, catapult 1.8 m, siege tower 2.5 m. Units never overlap static blocked cells (slide along them).
- **Breach:** when a wall or gate segment reaches 0 HP, it becomes rubble: its cells become passable (speed ×0.7) and it is removed from flow-field blocking.

### 5.4 Combat model
- **Targeting:** each combat entity has `aggroRange` (= its attack range + 6 m for melee, = its attack range for ranged). Every 5 ticks it picks the nearest valid enemy in aggroRange, preferring the target type in its `priority` list (§6). Units under a commander order `attack-target` keep that target.
- **Line of sight (§18):** units, towers and heroes under AI control only acquire and fire at enemies that are currently visible to their own side (§5.10; a structure counts as visible when any footprint cell is, and for ATT it must also be known). No shooting into the unseen. An ordered `attack-target` stays assigned while the target is out of sight (the unit walks toward it) but is only shot at once it is visible; an auto-acquired target that leaves vision is dropped.
- **Attacks:** cooldown-based. Melee damage is applied instantly at the end of a 0.3 s wind-up if the target is still within range + 0.5 m. Ranged attacks spawn a `Projectile` (arrow 45 m/s, bolt 55 m/s, catapult stone ballistic with 2.2 s flight, magic bolt 30 m/s). Projectiles hit the first enemy entity whose radius they cross, or the ground or a structure.
- **Damage formula:** `final = base × attackerMult × vsTypeMult × (1 − armor) × statusMults`. `vsTypeMult` comes from §6 (for example, ram vs gate ×1.0, arrows vs ram ×0.3).
- **Knockback:** `applyImpulse(entity, dir, meters)` moves the entity over 0.3 s, ignoring steering. Siege machines are immune. The event `knockback` is emitted so the client can play the stagger or ragdoll.
- **Status effects:** `slow(pct, t)`, `stun(t)`, `weaken(pct, t)`, `burn(dps, t)`, `invisible(t)`, `buff(speedPct, dmgPct, t)`. The strongest effect of each type applies; durations refresh.
- **Death:** HP ≤ 0 → emits `death{id, cause, killerSide, impulse}`, removes the entity and pays the bounty (§5.8).

### 5.5 Structures
- Map-owned structures (outer/inner walls, gates, core) belong to DEF and start each round at full HP.
- **Towers** auto-target per their priority list. Wall-walk towers get +4 m range.
- **Traps** are hidden from ATT (§5.10). They trigger on the first enemy ground unit or hero that enters the footprint (burning oil triggers by radius, §6). Traps have `charges`; at 0 charges the trap is removed. A triggered trap becomes visible to ATT for the rest of the round.
- **Gates** let DEF units pass and block ATT. They are destructible.
- **Repair** (DEF, battle and prep): command `repair{id}`. The structure regains 10 % maxHp per second until full, the repair is cancelled, gold runs out, or an enemy attack hits it (an attack pauses the repair for 2 s). Gold cost per HP = `repairCostPerHp` (§6). A destroyed **map** wall or gate segment can be **rebuilt** (`rebuild{id}`): cost and time come from §6; it is blocked if an ATT unit is within 4 m. A destroyed built structure cannot be rebuilt; build a new one.
- **Selling/moving:** in PREP, DEF may sell any built structure for a 100 % refund or move it (sell + place). In BATTLE, built structures cannot be moved or sold.

### 5.6 Attacker special mechanics
- **Ladder bearer:** a human commander gives it a move order onto (within `LADDER.orderSnapDist` = 4 m of) an outer wall segment; bots use the wave logic (end of route R2, or an outer wall segment that is the wave target). It walks to the nearest outer wall segment on its side of the moat and places a ladder in 4 s. This creates a `ladder` structure (ATT, HP from §6) with a link from the outer moat edge to the wall-walk cell above. The bearer then fights as infantry. Each ladder lets 1 unit climb per 1.0 s. When it is destroyed, the link is removed.
- **Siege tower:** drives to the outer wall segment nearest to its wave target and docks (it must touch the moat edge). Docked, it creates a ramp link with throughput 2 units/s. It is destroyed when its HP reaches 0. Units on the ramp fall off and take 30 damage.
- **Ram:** attacks only structures (gate ×1.0, walls ×0.4 of its damage). It knocks back enemy infantry in front (2 m) on each hit.
- **Catapult:** range 45 m, minimum range 12 m. Its AoE stone hits structures fully and units ×0.5. It auto-targets the nearest structure on its wave's route; a commander order can override.
- **Sapper and tunnel:**
  - **Human commanders:** a move order on a sapper within `TUNNEL.orderSnapDist` (8 m) of the tunnel entrance sends it to the entrance; there it goes underground and digs. Other units ordered there follow underground once the tunnel exists. The R3 wave rules below apply to bots.
  - A wave whose route is R3 must contain ≥1 sapper; otherwise the UI rejects the send.
  - The wave walks the surface part of R3 to the tunnel entrance. If the tunnel is not yet dug, the wave goes underground (`layer = UNDERGROUND`, not targetable, not visible to DEF) and the tunnel head advances `digSpeed` m/s per live sapper (max 2 sappers count).
  - When the head reaches the round's exit, the tunnel is **open**: the wave emerges there and follows `FF_ATT_CORE`. The exit is picked by the sim's seeded rng (DECISIONS 2026-12-12).
  - An open tunnel stays open for the rest of the round. Later R3 waves traverse it at speed ×0.8 without digging.
  - **Detection:** the tunnel and every unit inside it are revealed to DEF while the tunnel head or any underground unit is within `listeningRadius` of a listening post, or within 12 m of a DEF hero of class Thief or Mage. Revealed means DEF sees the tunnel path line, the head position and markers of the underground units, and the dig head is shown. The exit is not revealed until the tunnel opens (DECISIONS 2026-12-12). Underground units still cannot be attacked.
  - Detection persists for the rest of the round.
- **Sniper:** if it stands in a forest cell and has not fired in the last 3 s, it is invisible to DEF. Priority targets: hero > crossbowman/archer > priest > other.
- **Fantasy abilities:** see §6.6. They are cast by the commander with a target point (and, for freeze, a wall segment). Before PREP ends, ATT picks **2 of the 3** abilities as the round loadout (§18). If none is picked, the loadout is Fire Rain + Summon Troll.

### 5.7 Waves (bots only) and human orders
- **Humans have no waves (§18):** human attackers buy units (they spawn in the deploy zone) and command them with the normal `order` command (§5.9). `saveTemplate`, `sendWave`, `redirectWave`, `cancelWave` and the `sendTemplate` wheel options are rejected for humans (`bot_only`); the client has no route/target/template/Send-wave UI. Bots keep using waves internally, as described below.
- **Incoming banner (any group):** every ATT `order` (move, attack-move, attack-target) forms an **order group**. The banner rule below applies to bot waves and to order groups alike (an order group counts while its leader moves on its ordered path); its arrow uses the route nearest to the group.
- **Wave template** (`WaveTemplate`): `{ units: Record<UnitType, count>, route: R1|R2|R3, target: 'core'|'nearest_structure'|{structureId} }`. Templates are saved per player per match (max 6 slots) and persist between rounds of the same match.
- **Composing:** units are bought into a **staging group** in the deploy zone. Bought units spawn immediately in the deploy zone and stand idle.
- **Sending:** `sendWave{templateSlot | unitIds[], route, target}` turns the selected idle units into a wave. Each wave has a leader and follows its route polyline to the route end, then `FF_ATT_CORE` (target `core`), the nearest enemy structure along the remaining path (`nearest_structure`), or an A* path to the chosen structure. Units engage enemies within aggroRange and resume afterwards.
- **Limits:** max 24 units per wave; send cooldown 8 s (global for ATT); max 140 live ATT units (troll counts 5, siege machines count 3).
- **Redirect/cancel:** `redirectWave{waveId, route, target}` or `cancelWave{waveId}`. The wave stops for 3 s (the "loss of time"), then follows the new instructions. A cancelled wave returns to the deploy zone and becomes idle units.
- **Wave banner:** while a wave's leader is within 5 s of travel (along its path, at the wave's slowest unit speed) of any cell visible to DEF, and the wave is not underground, DEF sees a banner marker at the leader position with an arrow along the route. Event `wave_incoming{waveId, route}` fires once per wave when the banner first appears.
- **Wave repelled:** when every unit of a wave dies, and no unit of it reached layer 1 or entered the area inside the outer wall, the event `wave_repelled` fires (stats only; no bounty any more).
- **DEF kill bounty (replaces the repel bounty):** DEF receives `defKillBounty.gold` (25) for every `defKillBounty.every` (8) ATT units killed by DEF in the round, for humans and bots alike.

### 5.8 Economy
- Each side has `gold` (int) and `incomeAcc` (float).
- Every tick, `incomeAcc += passiveIncome × TICK_DT`; the whole gold part moves into `gold`.
- Bounties are paid immediately. Kills: per unit, troll ×5, hero (§6.5). ATT structure bounties: wall segment, tower, gate (§6.5). DEF: 25 gold per 8 ATT units killed (`defKillBounty`).
- Gold resets each round to the start budget (§6.5). Nothing carries over.
- **Opponent gold display:** each side sees the opponent's `spentFraction = spentThisRound / (startBudget + earnedThisRound)`, shown in quarters: "0–25 %", "25–50 %", "50–75 %", "75–100 %". The UI label is "Enemy has spent: …".

### 5.9 Commands (commander layer)
All commands are validated against side, phase, gold, zone, cooldowns and entity ownership. Invalid commands return `CommandResult{ok:false, reason}` and change nothing.

| Command | Side | Phases |
|---|---|---|
| `pickHero{class}` | both | PREP |
| `ready{}` | both | PREP |
| `pickAbilities{a,b}` | ATT | PREP |
| `buyUnits{type,count}` | ATT | PREP, BATTLE, OVERTIME |
| `saveTemplate{slot, template}` | ATT (bots only) | any |
| `sendWave{...}` / `redirectWave` / `cancelWave` | ATT (bots only) | BATTLE, OVERTIME (in PREP they only stage) |
| `castAbility{ability, point, structureId?}` | ATT | BATTLE, OVERTIME |
| `place{structureType, cell, rot}` | DEF | PREP; BATTLE (all); OVERTIME (traps only) |
| `sell{id}` / `move{id, cell, rot}` | DEF | PREP |
| `upgrade{id, upgrade}` | DEF | PREP, BATTLE |
| `buyGuard{type, count, spawn: 'core'\|reinforcementGateId}` | DEF | all three |
| `repair{id}` / `cancelRepair{id}` / `rebuild{id}` | DEF | all three (rebuild not in OVERTIME) |
| `callReinforcements{gateId}` | DEF | BATTLE, OVERTIME |
| `order{unitIds[], kind: move\|attackMove\|attackTarget\|hold\|stop, point?, targetId?}` | both (own units) | BATTLE, OVERTIME |
| `heroMode{on:boolean}` | both | BATTLE, OVERTIME |
| `wheel{option}` | both | BATTLE, OVERTIME (§11.6) |
| `surrenderRound{}` / `surrenderMatch{}` | both | §5.12 |

### 5.10 Fog of war (visibility)
- Visibility is computed per side every 4 ticks on a 2 m grid (128×128).
- **Always visible to both sides:** terrain, all map-owned structures (outer and inner walls, gates, core) and their HP, all built **walls and gates**, and **towers placed on Z_WALL**.
- **ATT vision sources:** own units and hero (radius 18 m; hero in commander-controlled AI state 22 m), siege machines 14 m, units standing on the hill (height > 6 m) 45 m, ATT buildings 18 m, watch towers 32 m. No permanent vision (DECISIONS 2026-12-08: ATT scouts the forest).
- **DEF vision sources:** every DEF structure (towers 32 m, other structures 10 m), guards 16 m, hero 22 m, permanent vision of the area inside the outer wall and the moat.
- **Hidden from ATT until revealed:** traps, DEF guards and DEF towers not on Z_WALL, listening posts, reinforcement gates. "Revealed" means the entity is in a currently visible cell of an ATT vision source (traps additionally need an ATT unit within 4 m, an ATT Thief within 8 m, or the trap having triggered once). Once revealed, a structure stays visible (last-known state) for the rest of the round; units are visible only while in vision.
- **Hidden from DEF:** underground units and tunnels until detected (§5.6), snipers per §5.6, invisible heroes.
- **Hero mode:** the server filtering is the same. The client applies extra presentation limits (§11.5).
- `viewFor(player)` includes **only** entities visible to that player's side. This is the only data sent to clients and the only data given to bots.

### 5.11 Round and match flow (state machine)
Phases: `LOBBY → PREP → COUNTDOWN → BATTLE → (OVERTIME) → ROUND_END → (next PREP | MATCH_END)`.

| Phase | Duration | Rules |
|---|---|---|
| PREP | 45 s | hero pick panel, building/buying. Ends early when both players send `ready` |
| COUNTDOWN | 3 s | hero picks revealed, all input locked |
| BATTLE | 360 s | realtime. The first time in a round that an outer wall segment or the main gate is destroyed, +180 s (`breachBonusSeconds`, once per round, event `battle_extended`) |
| OVERTIME | 30 s | starts only if core HP < 25 % maxHp at BATTLE 0:00. Building towers/walls/gates/reinforcement gates and rebuilding are blocked; traps, repairs and guards allowed. Happens at most once per round |
| ROUND_END | 6 s | result, round stats, next roles |

- **Round winner:** ATT wins when the core HP reaches 0 (immediately ends BATTLE/OVERTIME). DEF wins when the time runs out with the core alive.
- **Roles:** the attacker of round 1 is decided by seeded coin flip, or by the private room creator (§9.3). Rounds 1, 3 and 5 have the same attacker; rounds 2 and 4 swap.
- **Score:** a round win gives +1 point. After each round, if `|scoreA − scoreB| ≥ 2` → MATCH_END. After round 5 → MATCH_END, and the higher score wins. If the score is equal after round 5 (only possible after a voided round, which never happens in v1), the higher total core damage dealt wins; if that is also equal, P0 wins. This code path exists and has a unit test.
- **Hero persistence:** each player's last hero class is preselected in the next PREP.
- **Between rounds:** all entities except map structures are removed; map structures are reset; economies are reset.

### 5.12 Surrender and disconnect
- `surrenderRound`: allowed in BATTLE/OVERTIME after a confirm dialog. The opponent wins the round.
- `surrenderMatch`: allowed from round 2 onward (any phase) after a confirm dialog. The opponent wins the match.
- **Disconnect:** a 30 s grace timer starts. The match keeps running. During the grace period, the disconnected side is controlled by `BotPlayer` at **Easy** difficulty (autopilot). On reconnect within 30 s, control returns and the client receives a full snapshot. If the player has not reconnected after 30 s, they lose the match (ranked: counts as a loss with ELO change). If both players disconnect, the match is aborted with no ELO change.

---

## 6. Balance config (`packages/shared/src/balance/`)
All values are **defaults for tuning**. They are exported as typed `const` objects. Gameplay code imports them; nothing else stores them.

### 6.1 Global
| Key | Value |
|---|---|
| prepSeconds / countdownSeconds / battleSeconds / overtimeSeconds / roundEndSeconds | 45 / 3 / 360 / 30 / 6 |
| breachBonusSeconds (once per round, first outer wall / main gate destroyed in BATTLE) | 180 |
| overtimeCoreThreshold | 0.25 |
| maxRounds / winLead | 5 / 2 |
| waveSendCooldown / maxWaveSize / maxAttackerPop / maxDefenderGuards | 8 s / 24 / 140 / 40 |
| redirectDelay | 3 s |
| heroToggleCooldown / heroExitDelay | 3 s / 1.5 s |
| respawnBase / respawnPerDeath / respawnMax | 12 s / 2 s / 20 s |
| disconnectGrace | 30 s |

### 6.2 Economy
| Key | ATT | DEF |
|---|---|---|
| startBudget | 800 | 1200 |
| passiveIncome (gold/s) | 10 | 3 |
| bounty per enemy unit killed | 4 | 4 |
| bounty per enemy hero killed | 60 | 60 |
| bounty wall segment / tower / gate destroyed | 15 / 40 / 60 | – |
| defKillBounty (gold per N ATT units killed) | – | 25 per 8 |
| repairCostPerHp | – | 0.08 gold |
| rebuild map wall segment / gate | – | 100 g, 5 s / 250 g, 8 s |
| core repair | – | 0.25 g per HP, 60 HP/s |

### 6.3 Attacker units
| Type | HP | Speed m/s | Damage | Interval s | Range m | Cost | Notes |
|---|---|---|---|---|---|---|---|
| swordsman | 120 | 3.2 | 14 | 1.0 | 1.6 | 30 | vs structures ×0.5 |
| shieldbearer | 200 | 2.8 | 8 | 1.2 | 1.6 | 40 | aura: allies ≤4 m take −30 % ranged damage (does not stack) |
| archer | 70 | 3.2 | 12 | 1.5 | 22 | 35 | vs structures ×0.2 |
| ladderBearer | 90 | 2.6 | 8 | 1.2 | 1.6 | 45 | ladder: HP 150, place 4 s, 1 unit/s |
| ram | 900 | 1.4 | 180 | 3.0 | 2.5 | 250 | structures only; walls ×0.4; arrows/bolts vs ram ×0.3 |
| catapult | 400 | 1.2 | 120 AoE r3 | 6.0 | 12–45 | 300 | units ×0.5 |
| siegeTower | 1400 | 1.0 | – | – | – | 350 | ramp 2 units/s |
| sapper | 80 | 3.0 | 6 | 1.2 | 1.6 | 120 | digSpeed 1.1 m/s per sapper (max 2 count) |
| sniper | 60 | 3.0 | 45 | 4.0 | 40 | 90 | forest stealth |
| troll (ability only) | 1800 | 2.6 | 60 AoE r2.5 | 2.0 | 2.5 | – | structures ×2.0, knockback 3 m, pop 5 |

### 6.4 Defender guards and structures
| Type | HP | Damage | Interval s | Range m | Cost | Footprint | Notes |
|---|---|---|---|---|---|---|---|
| footman | 150 | 14 | 1.0 | 1.6 | 50 | – | speed 3.0 |
| crossbowman | 80 | 22 | 2.0 | 25 (+5 on wall-walk) | 60 | – | speed 3.0 |
| priest | 70 | heal 12 HP/s | – | 10 | 80 | – | heals lowest-HP ally in range |
| arrowTower | 600 | 15 | 1.0 | 28 | 150 | 3×3 | priority: heroes, infantry |
| ballista | 700 | 120 | 4.0 | 35 | 220 | 3×3 | ×2 vs siege machines & troll; priority: siege, troll |
| magicTower | 500 | 10 | 1.5 | 24 | 200 | 3×3 | applies slow 40 % + weaken 25 % for 3 s |
| listeningPost | 300 | – | – | listen 30 | 100 | 2×2 | detects tunnels (§5.6) |
| spikes | – | 40 per unit | – | footprint | 40 | 2×2 | 4 charges |
| burningOil | – | 60 dps for 4 s, r4 on ground below | reload 20 s | trigger r4 | 80 | 1×1 (Z_WALL only) | unlimited charges |
| iceRune | – | slow 60 % 4 s | – | footprint | 50 | 2×2 | 6 charges |
| trapdoor | – | kills infantry; hero 150 dmg + stun 1.5 s | – | footprint | 90 | 2×2 | 3 charges, ignores siege/troll |
| woodWall | 400 | – | – | – | 30 | 2×1 per segment | upgrade to stone 45 g |
| stoneWall | 1000 | – | – | – | 70 | 2×1 | |
| gate (built) | 1500 | – | – | – | 150 | 4×1 | reinforcement upgrade 100 g: +50 % maxHp |
| reinforcementGate | 800 | – | – | – | 200 | 4×4 | `callReinforcements`: 3 footmen, cooldown 45 s |
| map_wall / map_wall_weak / map_gate | 1500 / 900 / 3000 | | | | | | |
| map_inner_wall / map_inner_gate | 2000 / 2500 | | | | | | |
| core | 6000 | | | | | | no regeneration |

### 6.5 Fantasy abilities (ATT)
| Ability | Cost | Cooldown | Effect |
|---|---|---|---|
| fireRain | 350 | 60 s | point anywhere ATT has vision, or any castle cell; 3 s telegraph, then 4 s: units in r8 take 40 dps, structures 20 dps |
| freezeWall | 250 | 45 s | target a wall or gate segment; that segment and segments within 6 m take +100 % damage for 8 s; DEF units on them stunned 3 s; DEF towers within 6 m disabled 8 s |
| summonTroll | 450 | 90 s | spawns a troll at a point in ATT vision outside the outer wall; it joins as an idle unit (commander can order it or include it in a wave) |

### 6.6 Hero balance → §7.

---

## 7. Heroes

### 7.1 Hero controller (shared by client prediction and server)
- Kinematic capsule (radius 0.4 m, height 1.8 m) moving on the heightfield. It collides with blocking structures, modelled as oriented boxes generated from structure footprints and heights.
- Gravity −20 m/s², jump velocity 6.5 m/s.
- Heroes can use stairs (walk onto them), ladders (ATT hero only; a ladder is climbed automatically by walking into it while holding W) and siege tower ramps (ATT only).
- The hero cannot cross the moat except by bridge, ladder or ramp (it can walk in the moat, slowed ×0.4, but cannot climb the 8 m wall).
- **Inputs:** `{seq, dtMs (16.67), moveX, moveZ, yaw, pitch, buttons bitmask: jump, sprint, dodge, primary, secondary, q, e, r}`.
  - Shift tap (<200 ms) = dodge: 4 m dash in move direction over 0.25 s, i-frames 0.2 s, cooldown 4 s.
  - Shift hold = sprint (speed ×1.45, no attacks while sprinting).
- **Rates:** inputs are sampled at 60 Hz on the client and sent in batches every 50 ms. The server applies them in order with dt = 1/60 s. Max 6 inputs per batch; excess inputs are dropped.
- **Damage multiplier:** player-controlled hero ×1.15; AI-controlled hero ×0.6 and no ultimate (R).
- **Respawn** per §6.1: ATT at (240,128), DEF at (112,122). While the hero is dead, the player is forced into commander view.

### 7.2 Classes
| | Knight | Archer | Mage | Thief |
|---|---|---|---|---|
| HP / armor | 1000 / 30 % | 500 / 0 | 450 / 0 | 420 / 0 |
| Speed (sprint) | 4.5 (6.5) | 5.5 (7.5) | 5.0 (7.2) | 6.0 (8.5) |
| LMB | sword arc 100°, 2.5 m, 45 dmg, 0.9 s | charged bow 0.2–1.0 s → 30–90 dmg, arrow 60 m/s, gravity | magic bolt 35 dmg, 40 m/s, 0.7 s | dagger 35 dmg, 2 m, 0.5 s; backstab (target's rear 120°) ×3 |
| RMB | block: frontal 120°, −80 % damage, move ×0.5 | aim: FOV 70°→35°, move ×0.6 | aim: shows AoE reticle for Q/E/R | focus: reveals traps within 8 m while held, move ×0.5 |
| Q | Shield Bash: cone 3 m, 40 dmg, knockback 4 m, stun 1.5 s, cd 10 | Volley: 5 arrows in 1 s, 30 each, cd 8 | Fireball: 90 dmg AoE r4, range 40, cd 7 | ATT: Disarm Traps (reveal + disable traps within 8 m for the rest of the round), cd 15. DEF: Lay Trap (free spikes at feet, max 5 active), cd 20 |
| E | War Cry: allies r10 +20 % speed, +25 % damage, 6 s, cd 20 | Fire Arrow: 60 + burn 15/s 5 s; ×3 vs wood walls, built gates, ladders, siege machines; cd 12 | Ice Blast: point ≤25 m, r6 slow 50 % 3 s, inner r2.5 also stun 1.5 s; cd 14 | ATT: Sabotage (≤5 m): tower disabled 8 s, or gate opened (passable for all) 6 s. DEF: Sabotage siege machine: stopped & disarmed 6 s. cd 25 |
| R (ult) | Charge: 12 m dash 1.2 s, 120 dmg + knockback to units, 600 dmg to first wall/gate hit, cd 60 | Arrow Rain: point ≤50 m, after 1.5 s, r10, 50 dps 5 s, cd 60 | Meteor: point ≤45 m, 2.5 s delay, r7, 400 to units, 1200 to structures, cd 75 | Smoke Bomb: invisible 8 s (breaks on attack; visible to enemy heroes within 3 m). ATT within 6 m of the enemy core: R becomes Plant Charge: 2.5 s channel, explodes after 5 s, 900 core damage. Shared cd 75 |

### 7.3 Hero AI (when not player-controlled, and for bots)
- States: `HoldPosition` (default: stay within 6 m of the anchor point, fight enemies within 15 m), `FollowOrder` (execute the last commander order given to the hero), `Retreat` (HP < 25 % → move to own spawn until HP > 60 %; heroes regenerate 2 % maxHp/s when no damage was taken for 5 s).
- Uses Q/E when off cooldown and ≥2 enemies (or one enemy hero) are in the ability area. Never uses R.
- Aims at the target's current position (no leading).

---

## 8. Network protocol (`packages/shared/src/protocol/`)

### 8.1 Transport
- WebSocket at `wss://<host>/ws/match/<matchId>?token=<jwt|guest>` and `wss://<host>/ws/mm?token=<jwt>`.
- Every message is a msgpackr-encoded array `[type:uint8, payload]`. Message types are a TypeScript enum shared by client and server.
- **Protocol version:** the first client message is `hello{protocolVersion, clientBuild}`. On a mismatch, the server replies `error{code:'VERSION'}` and closes; the client shows "New version available — reload".

### 8.2 Client → server
| Msg | Payload | Rate limit |
|---|---|---|
| hello | protocolVersion, clientBuild | once |
| cmd | `{cid, command}` | 20/s |
| heroInput | `HeroInput[]` | 25/s |
| ping | `t` | 2/s |
| ack | lastSnapshotTick | 20/s |

Above the limits, messages are dropped. Above 3× the limit for 5 s, the server disconnects the client.

### 8.3 Server → client
| Msg | Payload |
|---|---|
| welcome | playerIdx, matchConfig, mapId, protocolVersion, serverTime |
| snapshot | `{tick, phase, phaseTimeLeft, score, round, sides, you:{gold, income, spentFraction}, enemySpentQuarter, entities: EntitySnap[], removed: id[], heroAck: lastProcessedInputSeq, fogDelta}` |
| events | `SimEvent[]` (damage numbers, deaths with impulse, knockbacks, structure stage changes, ability casts, wave_incoming, announcements) |
| cmdResult | `{cid, ok, reason?}` |
| pong | `t, serverTime` |
| matchEnd | result, per-round stats, eloDelta?, xpGained, unlocks[] |
| error | code, message |

- **Snapshots:** 20 Hz, one per tick, containing every entity visible to that player.
- **EntitySnap** fields: `id, type, side, x, z, y (cm int16), yaw (uint8), hp (uint16 scaled), state (uint8), flags`.
  - Heroes add `vy, pitch, abilityCooldowns`.
  - The player's own hero also includes `heroAck`.
- **Fog:** `fogDelta` contains only the changed cells of the 128×128 visibility grid, as run-length bytes. A full grid is sent in the first snapshot after welcome or reconnect.
- **Bandwidth target:** ≤ 10 KB per snapshot with 200 visible entities. Measured in P9.

### 8.4 Client timing
- The client renders remote entities **100 ms behind** the newest snapshot, interpolating linearly (yaw: shortest-arc). When a snapshot is missing, it extrapolates up to 150 ms.
- **Own hero:** client-side prediction with the shared hero controller. It keeps unacknowledged inputs and on every snapshot resets to the server state + `heroAck`, then replays the pending inputs. A correction above 2 m snaps; below that, it is smoothed over 100 ms.
- **Own hero abilities and attacks:** the visual effect (animation, muzzle effect) starts on the client immediately; damage only comes from the server.

---

## 9. Server (`apps/server`)

### 9.1 Worker routes
| Route | Purpose |
|---|---|
| `GET /` and static | client assets (Workers Static Assets, SPA fallback to `index.html`) |
| `POST /api/room` | create private room → `{code}` (6 chars, A–Z without O/I + 2–9). Body `{firstAttacker: 'creator'\|'joiner'\|'random'}` |
| `GET /api/room/:code` | room status |
| `POST /api/bot-match` | create a bot match → `{matchId}`. Body `{difficulty, tutorial?:boolean}` |
| `GET /ws/match/:id` | upgrade to `MatchDO` (id = `idFromName(matchId)`) |
| `GET /ws/mm` | upgrade to `MatchmakerDO` (singleton `idFromName('global')`) |
| `GET /api/health` | `{ok:true, build}` |

- **Auth:** `token` is either a Supabase access JWT or `guest:<uuid>`. The JWT is verified **once per connection** by calling Supabase `auth/v1/user` with it (via `supabase-js` `auth.getUser(token)`). The result is cached in the DO for the connection's lifetime.
- **Guests:** allowed for bot matches and private rooms only. Nothing is persisted for guests. Quick match requires login.

### 9.2 MatchDO
- **Holds:** `Match` (sim), player slots (`userId | guestId | bot`), sockets, the disconnect timers and the bots.
- **Tick loop:** `setInterval(step, 50)`. Each tick:
  1. apply the queued commands and inputs
  2. `match.step()`
  3. build and send a `viewFor` snapshot for each connected human
  4. run the bots every 2nd tick
- Measure the tick time. Log a warning if the average over 100 ticks is > 15 ms.
- **Lifecycle:** waits up to 60 s for both humans to connect (private room: until the joiner connects; the room expires 15 min after creation if nobody joins).
- **On MATCH_END:** sends `matchEnd`, persists the results (§10.3) with up to 3 retries and 2 s back-off, then closes the sockets after 10 s and clears the interval.
- **Reconnect:** a connection with the same `userId`/`guestId` takes over the slot.
- **Bot matches:** slot P1 = `BotPlayer(difficulty)`. The tutorial uses the scripted Easy bot (§12.4).

### 9.3 Private rooms
- `POST /api/room` creates a MatchDO in state `WAITING_FOR_JOIN` with the code as name.
- The creator connects immediately; the joiner enters the code in the UI.
- First attacker: creator choice or random. Private matches are **unranked** (no ELO change; stats and XP are recorded for logged-in users, XP at the normal rate).

### 9.4 MatchmakerDO
- **Queue entries:** `{userId, elo, joinedAt, socket}`. Only logged-in users can queue.
- **Matching loop** every 1 s. A pair is valid if `|eloA − eloB| ≤ window`, where for each player `window = min(100 + 50 × floor(waitSeconds / 5), 400)`; both windows must allow it.
- **On match:** create `matchId` (uuid) and send both players `matchFound{matchId}`. They connect to the MatchDO; the first attacker is random.
- **At 30 s wait:** send `offerBot{}`. The client shows the "Play vs bot" button; the player stays in the queue until they accept or leave.
- **Ranked:** quick-match games are ranked.

---

## 10. Backend data (Supabase)

### 10.1 Tables (`supabase/migrations/0001_init.sql`)
```sql
profiles(id uuid pk references auth.users on delete cascade,
  nickname text unique not null check (char_length(nickname) between 3 and 16 and nickname ~ '^[A-Za-z0-9_]+$'),
  elo int not null default 1000, season_elo int not null default 1000, season_id int not null,
  ranked_games int not null default 0,
  xp int not null default 0, level int not null default 1,
  created_at timestamptz default now())
seasons(id serial pk, name text, starts_at timestamptz, ends_at timestamptz)
matches(id uuid pk, mode text check (mode in ('ranked','private','bot','tutorial')),
  bot_difficulty text null, p0 uuid null, p1 uuid null, winner smallint,
  score0 smallint, score1 smallint, rounds jsonb, started_at timestamptz, ended_at timestamptz)
match_players(match_id uuid references matches, user_id uuid references profiles,
  player_idx smallint, elo_before int, elo_after int, xp_gained int, primary key(match_id,user_id))
player_stats(user_id uuid pk references profiles,
  att_round_wins int default 0, att_round_losses int default 0,
  def_round_wins int default 0, def_round_losses int default 0,
  match_wins int default 0, match_losses int default 0,
  hero_picks jsonb default '{"knight":0,"archer":0,"mage":0,"thief":0}',
  total_core_damage bigint default 0, attack_rounds int default 0,
  fastest_core_kill_ms int null, longest_defense_ms int null)
cosmetics(id text pk, kind text, name text, hero text null, rarity text, unlock jsonb)
unlocks(user_id uuid references profiles, cosmetic_id text references cosmetics,
  unlocked_at timestamptz default now(), primary key(user_id,cosmetic_id))
equipped(user_id uuid references profiles, slot text, cosmetic_id text references cosmetics,
  primary key(user_id,slot))
challenge_pool(id text pk, description text, metric text, target int, xp int)
user_challenges(user_id uuid, day date, challenge_id text, progress int default 0,
  completed bool default false, primary key(user_id, day, challenge_id))
season_rewards(user_id uuid, season_id int, league text, primary key(user_id, season_id))
```

- **Views:**
  - `leaderboard_all` (top 100 by `elo`, `ranked_games ≥ 5`)
  - `leaderboard_season` (top 100 by `season_elo` for the current season, ≥ 5 ranked games this season; tracked by `match_players` join)
  - `public_profiles` (nickname, elo, league, level, stats, equipped)
- **RLS:**
  - Everything is `select` for authenticated users on the views and on own rows.
  - `update` on `profiles.nickname` only for `auth.uid() = id`.
  - `insert/update/delete` on `equipped` only for own rows, only if the cosmetic is in own `unlocks`. This is checked by policy using `exists`.
  - All other writes go through the service role only.
- **Profile creation:** trigger on `auth.users` insert → creates `profiles` with nickname `player_<6 random digits>` and `player_stats`, and inserts the default unlocks (all `rarity='default'` cosmetics).

### 10.2 Leagues
Computed from `elo` (overall) or `season_elo` (season):
- Iron < 900
- Bronze 900–1099
- Silver 1100–1299
- Gold 1300–1499
- Diamond 1500–1699
- Master ≥ 1700

### 10.3 Match result persistence (Worker, `db.ts`)
- **Order of writes:** insert `matches`, then `match_players`, then update `profiles` (ELO, season ELO, XP, level, ranked_games), then upsert `player_stats`, then evaluate challenges, then grant unlocks.
- All of these run in one Postgres function `record_match(payload jsonb)` (SECURITY DEFINER, callable only by the service role), so that the write is atomic.
- **ELO:** standard Elo with K = 32, expected `E = 1/(1+10^((Rb−Ra)/400))`. It applies to ranked matches only, and identically to `season_elo`.
- **XP:**
  - win 100, loss 50, +10 per round won
  - bot matches ×0.5
  - tutorial completion 200 (once)
  - guests none
- **Level curve:** XP needed for level n→n+1 = `500 + 100 × (n − 1)`.
- **Seasons:** each season lasts one calendar quarter. Seed season 1 = the quarter containing the deploy date.
  - On the first match after a season ends, `record_match` rolls the player into the new season: `season_elo = 1000`, and it writes a `season_rewards` row for the league reached at the old season's end. That row grants the league emblem.

### 10.4 Daily challenges
- Every user gets 3 challenges per UTC day, chosen deterministically from `challenge_pool` by `hash(user_id, day)`.
- Pool (seed):
  - win 2 rounds as defender
  - win 2 rounds as attacker
  - deal 3000 core damage
  - kill 5 heroes
  - destroy 10 wall segments
  - repel 5 waves
  - win a match with each class (4 separate challenges)
  - plant a Thief charge
  - open a tunnel
- XP per challenge: 150–250.
- Progress is updated by `record_match` from the per-match stats payload.

---

## 11. Client (`apps/client`)

### 11.1 Application shell
- **Boot:**
  1. Capability check (WebGL2, desktop width).
  2. Load settings from `localStorage` (try/catch).
  3. Restore the Supabase session.
  4. Show the main menu.
- **Screens** (React, matching design §17):
  1. MainMenu
  2. Login/Register (e-mail, Google; "Play as guest")
  3. Nickname setup (first login)
  4. Matchmaking
  5. PrivateRoom (create: shows code and first-attacker choice / join: code input)
  6. BotSetup (difficulty)
  7. HeroSelect + Prep (in-game overlay)
  8. Battle HUD
  9. RoundEnd overlay
  10. MatchEnd (result, ELO delta, XP bar, unlocks, "Rematch")
  11. Profile and Leaderboard (tabs: overall, season)
  12. Unlocks (XP track and catalog, equip)
  13. Settings
  14. Tutorial
- **Rematch:** in private and bot matches, both players (bot auto-accepts) pressing Rematch within 20 s creates a new match with the same settings. In ranked play the button reads "Find new match".

### 11.2 GameSource abstraction
```ts
interface GameSource {
  connect(): Promise<Welcome>;
  sendCommand(cmd: Command): Promise<CommandResult>;
  sendHeroInputs(inputs: HeroInput[]): void;
  onSnapshot(cb): Unsub; onEvents(cb): Unsub; onMatchEnd(cb): Unsub;
  close(): void;
}
```
- `NetworkSource`: WebSocket implementation.
- `LocalSimSource`: runs `packages/sim` in a **Web Worker** with the bot as the opponent, and emits the same messages through the same msgpackr encoding. It supports `?latency=120&jitter=30&loss=0.02` URL params to simulate a network. It is used by `pnpm dev:client`, by the dev harness, and by the tutorial (§12.4).

### 11.3 Rendering
- **Renderer:** one `WebGLRenderer`, ACES tone mapping, sRGB output. One directional light (moon/dusk) with a 2048 shadow map limited to the camera frustum (cascade not required), hemisphere light, and exponential fog for atmosphere (forest, mist, torches as point lights with max 8 active shadows-off point lights).
- **Terrain:** a mesh from the heightfield with splat material (grass, dirt road, mud moat, rock).
- **Forest:** instanced tree meshes (≤ 3 types, `InstancedMesh`), seeded placement, density 1 tree per 30 m² of forest cells.
- **Units and heroes:** `SkinnedMesh` with shared `AnimationClip`s.
  - Animation updates run at full rate within 60 m of the camera, at 15 Hz beyond that, and are frozen beyond 150 m.
  - LOD: beyond 90 m, a static low-poly mesh (bind pose).
- **Structures:** modular castle pieces. Every wall segment has 3 visual damage stages (100–66 %, 66–33 %, 33–0 %) plus a rubble state. Debris is described in §11.8.
- **Readability:**
  - Team-colored outline on selected or hovered units.
  - Team-colored ground ring under heroes.
  - HP bars always shown for heroes, siege machines, gates, towers, core and walls below 100 %; shown for infantry only when selected or damaged in the last 3 s.
- **Fog of war rendering:** a 128×128 visibility texture is sampled in terrain/structure shaders. Never-seen areas are dark; seen-but-not-visible areas are desaturated at 50 % brightness. Entities not in the snapshot are not rendered.
- **Performance target:** p95 frame time ≤ 16.7 ms at 1920×1080 in the benchmark scene `?bench=1` (150 units, 20 structures being damaged, 40 active ragdolls, all VFX). Measured on the user's PC; results recorded in `PROGRESS.md`.
- **Graphics settings:** Low/Medium/High (numbers in `GFX`, `balance/client.ts`). They control shadows, shadow map size, ragdoll cap (8/40/60), debris chunk cap (30/100/150), tree density, render scale (0.6/1/1), antialiasing, particle cap and density, HP bar rule (Low: heroes and structures only), fog texture update rate (Low 4 Hz) and the animation LOD distances. The first start picks the preset with a 2 s frame-time probe in the menu (`GFX_PROBE`); the player can override it in Settings ("auto" = use the probe result).

### 11.4 Commander mode (default)
- **Camera:** perspective, pitch 55°, height (zoom) 20–120 m. **No keyboard camera movement** (no WASD / arrow keys / Q-E). Pan = hold the **middle mouse button** and drag (the map follows the cursor) or the screen edge (10 px). Rotate = hold the **right mouse button** and drag horizontally; Settings → Mouse → "Invert camera rotation" flips the direction (persisted, `siege.invertRotate`). Zoom with the wheel. Clamped to the map.
- **Selection:**
  - LMB click on an own unit selects it; LMB drag selects own units with a box (replaces the selection).
  - Shift+LMB click / Shift+LMB drag **adds** to the selection, repeatedly, never clearing or toggling it.
  - **Q** = select every own unit visible on screen whose type is one of the types in the current selection (added to it). Double-click on an own unit does the same for its type.
  - LMB on an own structure or (with no units selected) on an enemy selects it for inspection; LMB on empty ground with no units selected clears the selection.
  - Ctrl+1..9 assigns a group; 1..9 selects a group; double-tap focuses the camera on it.
- **Orders** (own units selected): LMB on ground = move; LMB on an enemy = attack target; A then LMB = attack-move; S = stop; H = hold. A/S/H stay on these keys (no conflict since the keyboard pan was removed) and are rebindable in Settings. RMB press cancels a pending targeting/build mode (Esc too); RMB drag rotates the camera.
- **Hotkeys:**
  - **F** = enter/exit hero mode
  - **Space** = camera to hero
  - **C** = camera to core
  - **X** = camera to last attacked area. The last attacked area is the position of the most recent damage to any own structure or the core; for ATT, the position of the most recent damage to an own unit.
  - **Tab** = scoreboard / round info
  - **Esc** = menu (surrender options)
- **Defender build panel:** the structure buttons show their cost. Clicking one shows a ghost preview snapped to the 1 m grid. R rotates by 90°. The preview is green or red per §5.2 validity. LMB places; Shift+LMB places repeatedly; RMB or Esc cancels. Walls support drag-to-draw a line of segments, with the total cost shown before release. Selecting an own structure shows Repair / Upgrade / Sell (prep) buttons and its HP.
- **Command panel layout:** bottom, narrow (≤ 620 px), organised into category tabs. Attacker: **Infantry** (swordsman, shieldbearer, archer) / **Siege** (ladder bearer, ram, catapult, siege tower) / **Special** (sapper, sniper) / **Abilities** (the 2 loadout abilities); the wave box (route, target, templates, Send wave) stays visible beside the tab. Defender: **Towers** (arrow tower, ballista, magic tower, listening post) / **Traps** / **Walls & Gates** (wood wall, stone wall, gate, reinforcement gate) / **Guards** (guard buttons, spawn point, Call reinforcements).
- **Attacker panel:**
  - Unit buttons, with counts staged into the current group.
  - The template slots 1–6 (click sends, Shift+click saves the staged units).
  - The route picker (R1/R2/R3, highlighted on the map as glowing lines).
  - Target picker (Core / Nearest structure / Click structure).
  - The "Send wave" button with a cooldown ring.
  - Ability buttons (2 loadout) with target mode.
  - The list of active waves (click to select or focus, buttons Redirect/Cancel).
- **Top bar:** gold, income/s, core HP bar (with 25 % mark), phase timer, score, round number, roles, enemy-spent quarter.
- **Minimap:** bottom-left, 220×220 px, showing fog, units as dots, structures, routes and wave banners. Clicking it moves the camera.
- **Prep:** a countdown, the Ready button, the hero pick strip (4 classes with ability tooltips and the equipped skin preview) and the ATT ability loadout picker.

### 11.5 Hero mode (first person)
- **F** enters. The camera blends from the commander camera to the hero's eye over 0.4 s. Pointer lock is on and the cursor hidden.
- Entering is denied if the toggle cooldown (3 s) is running or the hero is dead; the UI shows the reason.
- **Exit:** press F again → a 1.5 s "returning to command" bar, then the camera returns. Pressing F again during the bar cancels the exit.
- **Controls:** WASD, Space jump, Shift dodge/sprint (§7.1), LMB/RMB, Q, E, R. The mouse sensitivity is in settings.
- **HUD:**
  - crosshair
  - HP
  - ability icons with cooldowns
  - small core HP bar
  - gold
  - phase timer
  - kill feed and announcements
  - **no minimap**
- **View limits (design §5.3/§10):** FOV 80° (archer aim 35°). Camera far plane and fog distance are 70 m in hero mode (vs unlimited in commander). Fog-of-war still applies.
- **Own hero model:** first-person arms or weapon view model (placeholder until P12). The full model is hidden for the owner.
- **Army:** keeps executing its last orders. New orders are only possible through the wheels (§11.6).

### 11.6 Command and purchase wheels (hero mode)
- **Hold G** opens the **command wheel**, **hold B** the **purchase wheel**. Move the mouse toward an option and release to choose. Time is not paused.
- **ATT command wheel:**
  - All units: attack main gate
  - All units: retreat to deploy zone
  - All units: attack nearest tower
  - All units: hold position
- **DEF command wheel:**
  - Guards to core
  - Guards to main gate
  - Guards hold position
  - Guards attack nearest enemy
- **ATT purchase wheel:**
  - Send template 1 (buys missing units and sends)
  - Send template 2
  - Send template 3
  - Cast loadout ability 1 at the crosshair point
  - Cast loadout ability 2 at the crosshair point
- **DEF purchase wheel:**
  - Buy 3 footmen at core
  - Buy 2 crossbowmen at core
  - Repair most damaged wall segment
  - Repair core
  - Call reinforcements (first available gate)

### 11.7 Input remapping
- Every key binding listed in §11.4–11.6 can be rebound in Settings → Controls. Bindings are stored in `localStorage`.
- Conflicts within the same mode are rejected with a message. "Reset to defaults" restores them.

### 11.8 Battle feel (TABS-inspired physics, client only)
- **Hit stagger:** on a `damage` event, an additive procedural pose offset is applied to the spine and head bones for 0.25 s in the hit direction. A `knockback` event plays the server-driven displacement plus a stumble animation.
- **Ragdolls:** on `death`, the unit's skinned mesh is swapped to a Rapier ragdoll. The ragdoll has 11 bodies: pelvis, spine, head, 2× upper arm, 2× forearm, 2× thigh, 2× shin, joined by spherical/revolute joints with limits. It inherits the animation pose and velocity, plus the event impulse (explosions and the ram give strong impulses).
- **Ragdoll lifecycle:** ragdolls sleep after 3 s, sink into the ground after 10 s, and are removed. When the cap (settings) is exceeded, the oldest ragdoll is removed immediately.
- **Wall fracture:**
  - Each wall segment model has a pre-fractured variant: 8–14 chunks, generated offline in P13 by the `tools/assets/fracture.ts` Voronoi script, or authored by splitting the modular pieces.
  - At each stage change, 3–5 chunks detach as Rapier dynamic bodies with an outward impulse, with a dust burst.
  - At 0 HP, all remaining chunks fall and the rubble mesh appears.
  - Debris is cosmetic, sleeps after 4 s, and is removed after 20 s (or cap 150 bodies).
- **Other VFX:** projectiles visible (arrows, bolts, stones, magic), fire/ice/meteor/smoke particle effects, burning oil, fire rain, troll dust, and the core crystal glow, which flickers below 25 %.

---

## 12. Bot AI (`packages/sim/src/bot`)

### 12.1 Interface
`BotPlayer.update(view: PlayerView, nowTick) → Command[] + HeroInput[]`. It is called every 2 ticks and receives only the fog-filtered view.

### 12.2 Difficulty parameters
| Param | Easy | Medium | Hard |
|---|---|---|---|
| reaction delay (s) | 3.0 | 1.5 | 0.5 |
| max commands per second | 1 | 2 | 4 |
| ATT routes used | R1 only | R1 + R2 | R1 + R2 + R3, combined feints |
| ATT wave composition | fixed preset (6 swordsmen, 2 archers) | 3 presets incl. ram + ladders | adaptive: counters revealed defenses (ballista seen → more infantry; many towers → catapult) |
| ATT abilities | never | fireRain only, on ≥8 visible enemies | both loadout abilities, timed with waves |
| DEF build | fixed simple layout A | layout B + reacts with traps on the route of the last 2 waves | layout C + adapts to the observed routes, uses listening posts, rebuilds and repairs |
| repairs | none | walls < 40 % | walls < 60 %, core when not under attack for 3 s |
| hero | AI hero, Q/E only (AI multipliers) | player multiplier, Q/E | player multiplier, Q/E/R; Thief plants a charge, Knight charges the gate |
| hero target | nearest fight | fight with most allies | highest-value objective (blocking tower, siege machine, tunnel exit) |

- Layouts A/B/C are data files (`bot/layouts.ts`): lists of `{type, cell, rot}`, each within the DEF start budget.
- The ATT bot buys starting forces in PREP for ≈ 90 % of its budget and sends the first wave at BATTLE start + 2 s.

### 12.3 Behaviour rules (all levels)
- The bot never issues an invalid command more than twice in a row (it backs off 5 s).
- The bot picks a hero class per difficulty preference: Easy random, Medium/Hard ATT Knight or Thief, DEF Archer or Mage, then random 30 % of the time.
- The bot always sends `ready` 10 s before the end of PREP (Easy) / when done (Medium/Hard).

### 12.4 Tutorial (scripted, local)
- Runs in `LocalSimSource` with a `TutorialDirector` that pauses the sim at steps and shows instruction panels. A step completes when the player performs the action.
- **Round 1 (player attacks Easy bot):**
  1. camera controls
  2. buy units
  3. choose route R1
  4. send a wave
  5. enter hero mode (F)
  6. use Q
  7. exit
  8. send a wave via route R2 with a ladder bearer
  9. destroy the core (the bot's core HP is set to 2500 for the tutorial)
- **Round 2 (player defends):**
  1. place an arrow tower
  2. place spikes on R1
  3. buy guards
  4. repair a wall
  5. use the command wheel
  6. survive 90 s (shortened battle)
- On completion, it sets `tutorial_done` (server call `POST /api/tutorial-done`, authenticated → +200 XP once; guests: `localStorage` flag only).
- The main menu shows "Tutorial" always. On a first visit, a dialog suggests it.

---

## 13. Progression and cosmetics (catalog in `packages/shared/src/catalog.ts` and `supabase/seed.sql`)

- **Hero skins:** per class, 1 default + 3 unlockable = 16 skins. Skins are material/color variants and accessory toggles of the CC0 model (no new meshes required).
- **Army colors (trim/banner/cape):** 8 (1 default).
- **Banners (emblem on flags):** 10 (1 default).
- **Wall and tower styles:** 4 texture sets (1 default). A style is visible to both players on the owner's castle when defending.
- **Victory effects:** 4 core-destruction effects and 4 defense-victory effects (1 default each).
- **Titles:** 12 (1 default). **Profile emblems:** 6 league emblems + 6 level emblems.
- **Unlock sources:**
  - Level rewards: one item per level up to level 40. The table lives in the catalog.
  - Challenges give XP only.
  - The league emblem comes at season end, for the highest league reached.
- **Equip slots:** `skin_knight, skin_archer, skin_mage, skin_thief, army_color, banner, wall_style, victory_att, victory_def, title, emblem`. Equipped items of both players are sent in `welcome.matchConfig` and applied by both clients.
- Cosmetics never change gameplay values (a test asserts that the sim never imports the catalog).

---

## 14. Assets and audio

### 14.1 Sources (all CC0; record each in `docs/CREDITS.md`)
| Use | Pack |
|---|---|
| Castle walls, towers, gates, bridge, props | Kenney "Castle Kit" (kenney.nl) |
| Trees, rocks, terrain props | Kenney "Nature Kit" |
| Heroes (Knight, Ranger/Archer, Mage, Rogue/Thief) | KayKit "Adventurers" character pack (kaylousberg.itch.io), with its animation pack |
| Soldiers/guards | KayKit "Adventurers"/"Skeletons" rigs reused with team materials, or Quaternius "Ultimate Animated Characters"; use whichever pack shares the animation rig with the hero pack |
| Troll | Quaternius animated monsters pack (any CC0 large humanoid monster) |
| Siege machines, weapons | Quaternius "Medieval Weapons"/props packs; otherwise build from Kenney Castle Kit pieces + primitives |
| Sounds | Kenney "Impact Sounds", "RPG Audio", "Interface Sounds"; CC0 freesound.org files for horns, crowd and wall crumble |
| Music | CC0 orchestral/ambient tracks (e.g. from OpenGameArt filtered by CC0): one prep loop, one battle loop, one overtime loop, victory and defeat stingers |

- **Procurement:**
  1. Try to download each pack into `assets-src/<pack-name>/`.
  2. Use any pack the user has already placed there.
  3. For every logical asset ID still missing (a download failed, the pack is absent, or the pack has no suitable model), use **Meshy** if it is available (§14.4).
  4. **Every asset ID still missing after that is built by the agent itself in code** (§14.3), in the same session. Nothing is left as a gap and the agent never stops to wait for files.
  5. `assets-src/README.md` lists the source of every asset ID (pack, Meshy, or generated), so the user can later drop in a pack and rerun `pnpm assets:build`.
- **Priority:** when several sources exist for one ID, the build uses pack, then Meshy, then generated.
- **The game must remain fully playable with placeholders at all times.**
- **Pipeline:** `tools/assets/build.ts` uses `@gltf-transform` to convert and optimize the files into `apps/client/public/assets/` (merge, dedupe, Draco-free meshopt compression, KTX2 textures optional). Budgets:
  - ≤ 25 MB total download
  - ≤ 8k triangles per hero, ≤ 3k per soldier, ≤ 2k per wall segment
- **AssetRegistry:** maps logical IDs (`unit.swordsman`, `struct.arrowTower`, …) to either a GLB path plus animation map, or a placeholder factory. Placeholders:
  - capsules for humanoids (height 1.8, team colored)
  - boxes for walls
  - cylinders for towers
  - a glowing icosahedron for the core

### 14.2 Audio
- **Mixer channels:** master, music, sfx, voice, UI. Volumes are set in settings.
- **Music:** state-driven: prep loop → battle loop → overtime loop (crossfade 1.5 s) → victory or defeat stinger.
- **Positional SFX:** sword hits, arrow release and impact, ram thud, catapult launch and impact, wall crumble, trap triggers, spells.
- **Unit barks:** short shouts on wave send and charge. Sound budget: max 32 simultaneous voices with distance-based priority.
- **Announcements (voice or text with a sound cue):**
  - "Wave incoming" (DEF, on `wave_incoming`)
  - "The wall is falling" (any outer wall segment reaches 0)
  - "Gate breached"
  - "Core below 25 %"
  - "Overtime"
  - "Tunnel detected"
  - "Hero slain"
  - "Victory" / "Defeat"
- If no voice files are available, show the text and play a horn cue.


### 14.3 Generated models (fallback when a model is missing)
Generated models are a finished-quality replacement, not placeholders. They are low-poly, stylized and readable, and they match the serious medieval tone.

- **Location:**
  - generators: `tools/assets/generate/<category>/<id>.ts`
  - shared part library: `tools/assets/generate/lib/`, with bevelled box, tapered cylinder, lathe, extrude-from-shape, stone-block wall, plank, rope, cloth-banner plane, crystal
- **Output:** each generator builds the model from Three.js geometry in Node. `pnpm assets:generate` exports it with `GLTFExporter` to `assets-src/generated/<id>.glb`. The build pipeline (§14.1) treats generated GLBs exactly like pack GLBs, so the client never knows the difference.
- **Humanoids (heroes, soldiers, guards):**
  - One shared skeleton, `humanoid_v1`: pelvis, spine, chest, neck, head, and for each side upper arm, forearm, hand, thigh, shin, foot. Bone names match the ragdoll mapping (§11.8).
  - Bodies are composed from rigid parts, each skinned 100 % to one bone (no soft skinning).
  - Each unit type has its own silhouette and gear, for example: Knight plate and greatsword with shield; Archer hood and longbow; Mage robe, staff and glowing runes; Thief cloak and dagger; shieldbearer tower shield; ladder bearer carries a ladder; sapper shovel and lamp; priest robe and censer.
  - Team-color material slots are named `team_primary` and `team_trim`.
- **Animations:** keyframe `AnimationClip`s written in code for `humanoid_v1`: idle, walk, run, attack_melee, attack_ranged, cast, block, hit, climb, carry, death_fallback. Every unit type uses the shared clips, plus per-class variants where the weapon requires them.
- **Troll:** the same approach with a scaled `humanoid_v1` (proportions ×1.8, hunched).
- **Siege machines:** ram, catapult and siege tower, made from plank, rope and wheel parts. They have named moving nodes (the catapult arm, the ram log, the wheels), animated by the client.
- **Castle and environment:**
  - modular wall segment (4 m), with 3 damage stages and rubble
  - corner bastion
  - gate (open and closed nodes)
  - bridge
  - inner keep pieces
  - core crystal
  - every tower and trap type
  - wood and stone walls
  - reinforcement gate
  - trees (3 types), rocks, torches
- **Fracture chunks:** for wall segments, the fracture chunks (§11.8) are generated by splitting the stone-block layout into block clusters.
- **Textures:** none are required. Generated models use vertex colors and/or flat materials with procedural noise in the shader, so they stay within the budget.
- **Quality bar (DoD for each generated model):**
  - stays within the triangle budget of §14.1
  - its class or type is recognizable from the commander camera at 60 m (silhouette and color)
  - animations loop without popping
  - a Playwright screenshot `?dev=gallery` shows every generated model on a turntable grid, saved to `e2e/artifacts/gallery.png`


### 14.4 Meshy (AI-generated models)
Meshy is used through the Meshy plugin's skill `meshy-3d-agent:meshy-3d-generation`, or `meshy-cli` run with `npm exec`, following that skill's instructions.

- **Availability:** Meshy is available when the skill or the CLI exists in the session and `meshy auth status` succeeds. If login is needed, the agent starts the device login and shows the user the URL and code.
- **When Meshy is unavailable:** if it is missing or login is not completed, skip Meshy and use §14.3. Do not block.
- **Cost (the one allowed question):** Meshy spends the user's paid credits. This is the one place where the agent asks the user before acting.
  1. At the start of P12, the agent lists every asset ID it intends to make with Meshy.
  2. It shows the estimated credit cost (per the skill's Delivery reference) and the current balance.
  3. It asks for approval once.
  4. It spends only within the approved total and records the approval and the actual spend in `docs/DECISIONS.md`.
  5. IDs that are declined or over budget go to §14.3.
- **Candidates:** the order is by value.
  1. the 4 heroes
  2. troll
  3. ram, catapult, siege tower
  4. core crystal
  5. soldier and guard types
  Castle wall segments are **never** made with Meshy: they must align with the 4 m sim grid and need damage stages and fracture chunks. They come from a pack or §14.3.
- **Static models:** text-to-3d (preview, then refine with texture), or image-to-3d with `smart-topology`. Prompts describe a low-poly, stylized, serious medieval-fantasy look with a neutral base color, so team colors can be applied as tint.
- **Triangle budgets:** the target polycount follows the budgets in §14.1 (hero ≤ 8000, soldier ≤ 3000, siege machine ≤ 6000). Use remesh when the output is above budget.
- **Characters:**
  1. Generate in an A-pose, textured.
  2. Run `rigging` with the correct height: hero 1.8 m, soldier 1.75 m, troll 3.2 m.
  3. Take the bundled walk and run clips.
  4. Add catalog animations through `animate` for idle, melee attack, ranged attack/cast, hit, death and climb. If a clip is missing from the catalog, author it in code for that rig, as in §14.3.
- **Bone mapping:** a `boneMap` per rig in `AssetRegistry` maps the Meshy bone names to the `humanoid_v1` roles used by the ragdoll (§11.8) and the hit stagger.
- **Output handling:** downloaded GLBs go to `assets-src/meshy/<asset-id>/`. Textures are downscaled to ≤ 1024 px by the build pipeline, so the 25 MB total budget still holds. The Meshy task IDs are recorded in `assets-src/README.md`.
- **Quality bar:** the same as §14.3: within budget, recognizable at 60 m, animations loop without popping, and shown in the `?dev=gallery` screenshot. A Meshy model that fails the bar is replaced by a §14.3 model; it is not regenerated, unless regeneration fits inside the approved budget.

---

## 15. Testing and tooling

### 15.1 Unit tests (Vitest, `packages/sim`, `packages/shared`)
Each sim module has tests for its rules. The phase DoDs name the minimum test cases.

### 15.2 Headless match runner
`pnpm sim:match --att=hard --def=medium --seed=42` runs a full match bot-vs-bot in Node at max speed and prints:
- phase transitions
- waves sent
- structures destroyed
- the core HP timeline (every 10 s)
- the round winners
- the final score

### 15.3 Balance batch
`pnpm sim:balance --rounds=200 --difficulty=hard` runs N rounds, Hard vs Hard, with random seeds and random hero picks, and writes `reports/balance-<date>.md` containing:
- the ATT win rate (overall, per route usage, per ATT hero class, per DEF hero class)
- the average core damage
- the average round time
- the overtime frequency

**Target:** ATT win rate 40–60 % overall, and no hero class above 60 % or below 40 % win rate in either role. These targets are reached by tuning the values in `balance/` only.

### 15.4 E2E (Playwright, `e2e/`)
- `smoke.spec.ts`: open `/`, no console errors, the main menu is visible.
- `local-match.spec.ts`: `/?dev=local&bot=easy&fast=1` (fast = sim runs at 4× with PREP 5 s); the test buys units, sends a wave, enters and exits hero mode, and waits until ROUND_END is shown.
- `private-room.spec.ts` (from P9): two browser contexts as guests; one creates a room, the other joins with the code, and both reach PREP.

---

## 16. `CLAUDE.md` content (created in P0)
```
# SIEGE – agent rules
- Read docs/TECH_PLAN.md, docs/PROGRESS.md, docs/DECISIONS.md at session start.
- Load the plugin skills listed for the current phase in TECH_PLAN §0.4 (Cloudflare, Supabase, Playwright, parallax-threejs, Meshy). If a plugin is missing, continue without it.
- One phase per chat session. Work on main. Commit per requirement: "P<n> <REQ-ID>: ...".
- Never change gameplay intent from docs/SIEGE_game_design.md. Clarifications are in TECH_PLAN §18.
- All tunable numbers live in packages/shared/src/balance. Never hard-code them.
- packages/sim must not import three, react, DOM, or Cloudflare APIs.
- The game must stay playable with placeholder assets.
- If a 3D model is missing: CC0 pack, then Meshy (TECH_PLAN §14.4; ask the user once to approve the credit cost), then generate it yourself in code (§14.3). Never wait for the user to supply assets.
- Before ending: pnpm check must pass; update docs/PROGRESS.md.
- If something is unspecified, choose the simplest consistent option, implement it, log it in docs/DECISIONS.md. Do not stop to ask (sole exception: approving Meshy credit spending, §14.4).
```

---

## 17. Phases (one chat session each)

> Each requirement has an ID and a **DoD**. Every requirement also meets the Global DoD (§0.2).

### P0 — Project scaffold
| ID | Requirement | DoD |
|---|---|---|
| P0-1 | pnpm monorepo per §3 with `shared`, `sim`, `client`, `server` workspaces, `tsconfig.base.json` strict, ESLint+Prettier | `pnpm install` and `pnpm typecheck` succeed on a clean clone |
| P0-2 | Root scripts per §0.3 (stubs allowed for `sim:*`, `e2e`, `deploy`, `db:push`) | every script exists; `pnpm check` passes |
| P0-3 | `docs/` folder: copy the design doc, this plan as `TECH_PLAN.md`, `PROGRESS.md` with every requirement ID of P0–P16 as unchecked boxes, empty `DECISIONS.md`, `CREDITS.md` | files present; PROGRESS lists all IDs |
| P0-4 | `CLAUDE.md` per §16 | file present |
| P0-5 | Client Vite app renders a Three.js scene with a rotating cube and a React overlay "SIEGE"; the desktop-only gate (§1) | `pnpm dev:client` shows it; under 1280 px width the gate message shows |
| P0-6 | Worker skeleton with `/api/health` and static assets binding; `wrangler.toml` with `MatchDO` and `MatchmakerDO` classes (empty), SQLite migration tag, `[limits] cpu_ms = 300000` | `pnpm dev` → `curl localhost:8787/api/health` returns `{ok:true}`; `pnpm build` bundles the Worker |
| P0-7 | Vitest set up in `shared`/`sim` with one sample test; Playwright set up with `smoke.spec.ts` | `pnpm test` and `pnpm e2e` pass |
| P0-8 | `packages/shared` modules: `rng` (mulberry32), `math` (vec2/vec3 helpers, angles), `types` (Side, PlayerIdx, ids) | unit tests for rng reproducibility and angle wrap pass |

### P1 — Simulation core: map, navigation, movement, generic combat
| ID | Requirement | DoD |
|---|---|---|
| P1-1 | Map data `blackforest.ts` per §5.2 (all coordinates, zones, routes, tunnel path, stairs, segments) and the map builder producing heightfield, nav layers, zone masks and map structures | test: segment counts (outer wall 78 incl. 10 weak + 1 gate; inner wall 22 + 1 inner gate), core position, every route waypoint on a passable cell, zones do not overlap moat |
| P1-2 | World/entity model (§5.1), fixed tick, event queue, seeded RNG | test: 100 ticks with the same seed give an identical state hash |
| P1-3 | Two-layer nav grid with links; `FF_ATT_CORE` with destructible-cost rule; A* for orders; throttled recompute (§5.3) | tests: path from deploy zone to core exists via the gate; closing the gate makes the cheapest path go through the gate (cost) rather than infinite; adding a ladder link changes the field on the west side; recompute ≤ 8 ms (Node benchmark test, logged) |
| P1-4 | Unit movement: route-following → flow field, separation, moat/forest speed multipliers, layer transitions on links (§5.3, §5.7 basic) | test: 30 swordsmen spawned in the deploy zone reach the outer gate area on R1 within 40 s with no overlaps > 30 % of radius |
| P1-5 | Generic combat: targeting, melee wind-up, projectiles, damage formula, status effects, knockback, death events (§5.4) | tests: melee kill time matches HP/DPS ±1 tick; projectile hits a moving target; slow and stun apply and refresh; knockback emits an event |
| P1-6 | Structures: HP, blocking cells, breach to rubble, gates passable for DEF only (§5.5) | test: destroying a gate makes `FF_ATT_CORE` pass through it at normal cost; DEF unit walks through an intact gate, ATT unit does not |

### P2 — Simulation content: all units, structures, traps, abilities, economy
| ID | Requirement | DoD |
|---|---|---|
| P2-1 | Balance config files with every table in §6 | values typed; snapshot test of the config shape |
| P2-2 | All ATT unit types incl. shieldbearer aura, ram, catapult (min range, AoE), sniper stealth (§5.6, §6.3) | one test per unit verifying its special rule |
| P2-3 | Ladder bearer + ladder structure + links; siege tower docking + ramp throughput (§5.6) | test: R2 wave with 2 ladder bearers gets units onto layer 1 and then down the stairs into the courtyard; destroying the ladder removes the link |
| P2-4 | Tunnel: dig, underground state, open tunnel reuse, detection by listening post / Thief / Mage proximity (§5.6) | tests: digging time ≈ length / (digSpeed × sappers); wave emerges at the cellar exit; listening post in range flags detection; no detection → DEF view contains no tunnel data |
| P2-5 | All DEF structures and guards: towers (priorities, wall bonus, magic slow/weaken), listening post, traps (charges, triggers, hidden state), walls/gates/upgrades, reinforcement gate (§5.5, §6.4) | one test per structure type |
| P2-6 | Placement validation per zones and rules; sell/move in PREP; repair, rebuild, core repair (§5.2, §5.5) | tests for valid/invalid placement in each zone; repair costs gold per HP and is paused by damage; rebuild blocked with an enemy within 4 m |
| P2-7 | Economy: passive income, bounties, wave repelled, reset per round, spentFraction quarters (§5.8) | tests: income over 10 s = rate × 10; bounty paid on kill; wave repelled bounty only when the condition holds |
| P2-8 | Waves: templates, staging, send, limits, cooldown, redirect/cancel delay, banner rule & `wave_incoming` event (§5.7) | tests: 25-unit wave rejected; second send within 8 s rejected; redirect stops the wave for 3 s; banner appears 5 s ± 0.2 s before the first visibility of the leader |
| P2-9 | Fantasy abilities fireRain, freezeWall, summonTroll + loadout rule (§6.5) | test per ability; casting an ability that is not in the loadout is rejected |

### P3 — Match flow, fog of war, commands
| ID | Requirement | DoD |
|---|---|---|
| P3-1 | Phase state machine with all durations, early start on both ready, overtime rule, round end, role swap, scoring and match end incl. the tie-break path (§5.11) | tests: 2:0 ends after round 2; 2:1 continues; 3:2 after 5 rounds; overtime triggers only below 25 % and only once; tie-break function unit-tested |
| P3-2 | Command layer with validation per §5.9 table | test: every command rejected in a wrong phase and with insufficient gold; accepted otherwise |
| P3-3 | Fog of war per §5.10 and `viewFor` filtering | tests: hidden trap absent from the ATT view until revealed; Z_WALL tower present; sniper in forest absent from the DEF view; underground units absent unless detected |
| P3-4 | Surrender round/match and the disconnect autopilot hook (`setControlledByBot(playerIdx, difficulty|null)`) (§5.12) | tests: surrenderMatch rejected in round 1, accepted in round 2 |
| P3-5 | Snapshot builder for a `PlayerView` (entity snaps, fog delta RLE, quantization) in `shared/protocol` | test: encode→decode roundtrip; 200-entity snapshot ≤ 10 KB |

### P4 — Heroes in the simulation
| ID | Requirement | DoD |
|---|---|---|
| P4-1 | Hero controller (§7.1): capsule movement, gravity, jump, sprint, dodge, collisions, stairs/ladders/ramps | tests: cannot pass through a wall box; can climb stairs to layer 1; ATT hero climbs a ladder; DEF hero cannot use a ladder |
| P4-2 | HeroInput processing at 60 Hz substeps with seq ack; mode flags (player-controlled vs AI), toggle cooldown 3 s and exit delay 1.5 s (§7.1, §11.5) | tests: the toggle is rejected within 3 s; the multiplier switches between 1.15 and 0.6 |
| P4-3 | Four classes with LMB/RMB/Q/E/R per §7.2 incl. side-dependent Thief Q/E/R and Plant Charge | one test per ability (16+) verifying damage, area, cooldown and the side rule |
| P4-4 | Death, respawn timer growth and cap, spawn points (§6.1, §7.1) | test: respawn times 12, 14, 16, 18, 20, 20 |
| P4-5 | Hero AI (§7.3) | test: the AI hero never casts R; it retreats below 25 % HP |
| P4-6 | Hero events for the client (ability cast, hit, charge planted) | events are emitted with positions; test |

### P5 — Bot AI and headless tools
| ID | Requirement | DoD |
|---|---|---|
| P5-1 | `BotPlayer` with the difficulty parameter table, ATT and DEF logic, layouts A/B/C (§12.1–12.3) | test: the bot only reads `PlayerView` (type-level: its update signature accepts only `PlayerView`); the bot never sends > its commands/s budget |
| P5-2 | `pnpm sim:match` (§15.2) | Hard vs Hard runs to MATCH_END in < 20 s of wall time and prints the log |
| P5-3 | `pnpm sim:balance` (§15.3) and the report file | a 200-round report generated; the result recorded in PROGRESS.md (target tuning happens in P16) |
| P5-4 | Difficulty sanity | Hard ATT beats Easy DEF in ≥ 80 % of 50 rounds; Hard DEF beats Easy ATT in ≥ 80 % of 50 rounds (test, can be marked slow and run in `pnpm check`) |

### P6 — Client foundation and rendering with placeholders
| ID | Requirement | DoD |
|---|---|---|
| P6-1 | `GameSource` interface, `LocalSimSource` in a Web Worker with latency/jitter/loss params (§11.2) | `/?dev=local&bot=medium` starts a match against the bot |
| P6-2 | `AssetRegistry` with placeholders for every entity type (§14.1) | every entity type renders a distinct placeholder |
| P6-3 | Terrain, moat, hill, forest (instanced), castle geometry from map data, lighting and atmosphere (§11.3) | screenshot by Playwright `?dev=local&shot=overview` saved to `e2e/artifacts/` shows the castle, moat, forest and routes |
| P6-4 | Entity rendering with interpolation 100 ms behind, HP bars per the rules, team colors relative to the viewer | with `latency=120&jitter=30`, units move without visible teleporting (manual check + unit test of the interpolation buffer) |
| P6-5 | Commander camera (§11.4) with pan/zoom/rotate/clamp and hotkeys Space/C/X | manual checklist in PROGRESS.md; camera clamp unit test |
| P6-6 | Fog-of-war rendering from the visibility grid (§11.3) | hidden areas render dark; entities not in the view are not drawn |
| P6-7 | `local-match.spec.ts` skeleton (the match starts, the canvas is non-blank) | e2e passes |

### P7 — Commander UX: prep, building, waves, HUD
| ID | Requirement | DoD |
|---|---|---|
| P7-1 | Selection (click, box, shift, groups, double-click type) and orders (move, attack, attack-move, stop, hold) | manual checklist; unit test for the box-selection projection |
| P7-2 | DEF build panel: ghost preview, validity colors, rotate, wall drag-line, place/sell/move in PREP, repair/upgrade/rebuild buttons, guard purchase, reinforcement call (§11.4) | every DEF command from §5.9 reachable from the UI; e2e: place an arrow tower in PREP |
| P7-3 | ATT panel: staging, templates 1–6, route picker with map highlight, target picker, send with cooldown ring, wave list with redirect/cancel, abilities with targeting, loadout picker in PREP | every ATT command from §5.9 reachable; e2e: buy and send a wave |
| P7-4 | Top bar, minimap (click to move), enemy-spent indicator, announcements area, phase timer, score/round/roles | all fields update from snapshots |
| P7-5 | Prep overlay: hero pick strip with tooltips (hidden from the opponent until COUNTDOWN), Ready button, countdown; RoundEnd and MatchEnd overlays (MatchEnd shows placeholders for ELO/XP until P10/P11) | full bot match playable start to finish in `LocalSimSource`; `local-match.spec.ts` reaches ROUND_END |
| P7-6 | Esc menu with surrender round/match (rules from §5.12, confirm dialogs) | e2e: surrender round → ROUND_END with the opponent's point |

### P8 — Hero mode on the client
| ID | Requirement | DoD |
|---|---|---|
| P8-1 | Enter/exit flow with camera blend, pointer lock, cooldown and exit-delay UI, death → forced commander (§11.5) | manual checklist; e2e: press F, then hero HUD visible; press F, after 1.5 s commander HUD visible |
| P8-2 | First-person controller using the shared hero controller with client prediction and reconciliation (§8.4) | with `latency=150&jitter=40` movement is smooth; unit test: the replay after a correction converges to the server position |
| P8-3 | View-model placeholders and attacks/abilities for 4 classes with instant local VFX and server-authoritative damage | every ability castable and visible; damage numbers appear from server events |
| P8-4 | Hero HUD (crosshair, HP, cooldowns, core bar, gold, timer, kill feed), FOV and 70 m view distance, no minimap (§11.5) | matches the spec |
| P8-5 | Command and purchase wheels (§11.6) for both sides | every wheel option executes its command; e2e: the DEF wheel "Guards to core" issues the order |

### P9 — Online play: server, protocol, private rooms, bot matches online
| ID | Requirement | DoD |
|---|---|---|
| P9-1 | Protocol messages (§8) with msgpackr codecs and version check | unit tests for every message roundtrip |
| P9-2 | `MatchDO` running the sim at 20 Hz, per-player snapshots, command and input queues, rate limits, tick-time logging (§9.2) | local `wrangler dev`: two guest clients play a full match; average tick time logged ≤ 15 ms with 200 entities |
| P9-3 | `NetworkSource` client implementation with interpolation, prediction, ping display (Tab scoreboard) | the client works identically with `NetworkSource` and `LocalSimSource` |
| P9-4 | Private rooms API + UI (create → code, join by code, first-attacker option), room expiry (§9.3) | `private-room.spec.ts` passes |
| P9-5 | Online bot matches via `/api/bot-match` (BotSetup screen) | a bot match runs in the DO; the client is not running the sim |
| P9-6 | Reconnect within 30 s with a full snapshot, autopilot during the grace period, loss after 30 s, both-disconnected abort (§5.12) | e2e or integration test: close socket → reconnect after 10 s → same slot; scripted test for the 30 s loss |
| P9-7 | Deploy to Cloudflare (`pnpm deploy`) with a `README` section on required secrets | the deployed URL serves the client; a private room works between two machines (manual check noted in PROGRESS.md) |

### P10 — Accounts, matchmaking, ELO, stats, leaderboards
| ID | Requirement | DoD |
|---|---|---|
| P10-1 | Supabase migrations (§10.1) incl. RLS, views, profile trigger, `record_match` function; seed (seasons, cosmetics placeholder rows, challenge pool) | `pnpm db:push` applies cleanly to a fresh project; SQL tests (or a Vitest integration test against local Supabase) for RLS: a user cannot update another user's profile or ELO |
| P10-2 | Client auth screens: e-mail register/login, Google OAuth, guest play, nickname setup with validation and uniqueness error, logout | manual checklist; nickname rules enforced client- and DB-side |
| P10-3 | Worker JWT verification and guest tokens (§9.1) | invalid token → `error{AUTH}`; guests rejected from `/ws/mm` |
| P10-4 | `MatchmakerDO` with widening ELO window and a bot offer after 30 s (§9.4); Matchmaking screen with timer and "Play vs bot" | two test accounts get matched; a solo account sees the bot offer at 30 s and can accept it |
| P10-5 | Result persistence via `record_match` with ELO (K=32), season ELO, stats incl. fastest core kill and longest defense, ranked/private/bot rules (§10.3) | unit tests for the Elo math; integration: after a ranked match, both profiles have the expected ELO; a private match changes no ELO |
| P10-6 | Profile screen (stats per §10.1 and design §14.2, league badge) and Leaderboard (overall/season, top 100, own rank) | data loads; the own row is highlighted |

### P11 — Progression: XP, levels, challenges, unlocks, cosmetics
| ID | Requirement | DoD |
|---|---|---|
| P11-1 | Full cosmetics catalog per §13 in `catalog.ts` + seed, level reward table to level 40 | the seed contains every item; a test asserts that catalog IDs equal the seed IDs |
| P11-2 | XP and level calculation in `record_match`, tutorial-done endpoint (§10.3, §12.4) | integration test: win as a logged-in user → XP +100 + 10/round; bot ×0.5 |
| P11-3 | Daily challenges: assignment, progress from match stats, completion XP (§10.4); shown in the Unlocks screen | integration test with a fixed day: same 3 challenges for the same user; progress updates |
| P11-4 | Season rollover and league emblem grant (§10.3) | integration test simulating a season end |
| P11-5 | Unlocks screen (XP track, catalog grid with locked/unlocked, equip per slot) and MatchEnd XP bar + new unlocks | equip persists (RLS-protected); equipped cosmetics of both players visible in a match (with placeholders: color/tint changes) |
| P11-6 | Sim isolation test: `packages/sim` does not import the catalog | test passes |

### P12 — Real assets
| ID | Requirement | DoD |
|---|---|---|
| P12-1 | Asset procurement per §14.1: download the packs where possible; check Meshy availability, present the Meshy asset list + estimated credits and get the user's approval once (§14.4); write `assets-src/README.md` mapping every logical asset ID to its source (pack, Meshy, or generated) | README present; every ID in `AssetRegistry` has a source; the Meshy approval and spend are recorded in DECISIONS.md (or "Meshy unavailable/declined") |
| P12-1b | Meshy generation for the approved IDs (§14.4): models, rigging, animations, bone maps | every approved ID is delivered as a GLB in `assets-src/meshy/` and passes the quality bar, or is reassigned to §14.3 with the reason logged |
| P12-2 | `tools/assets/build.ts` optimization pipeline with budgets (§14.1); source priority pack → Meshy → generated for the same ID | `pnpm assets:build` outputs to `public/assets/`; budget check fails the build when exceeded |
| P12-2b | Generators for **every asset ID without a pack or Meshy model** per §14.3 (shared part library, `humanoid_v1` skeleton and code-authored animations, siege machines, castle pieces with damage stages, environment), `pnpm assets:generate`, `?dev=gallery` page | no asset ID is left on a P6 placeholder; `gallery.png` shows all models; every generated model meets the §14.3 quality bar |
| P12-3 | Castle modular pieces mapped onto the map segments, gates, inner keep, bridge, core crystal; 3 damage stages + rubble per wall segment | the castle looks like a stone castle; segments still align with sim cells (debug overlay `?debug=nav`) |
| P12-4 | Heroes (4) and soldiers/guards with animations (idle, walk, run, attack, hit, death fallback, climb), troll, siege machines; skins as material variants | every entity uses real models; animation state comes from the snapshot `state` |
| P12-5 | Forest, rocks, props, torches; terrain textures | the overview screenshot is updated in `e2e/artifacts/` |

### P13 — Battle feel: ragdolls, fracture, VFX
| ID | Requirement | DoD |
|---|---|---|
| P13-1 | Rapier init (WASM) in the client, a fixed 60 Hz physics step decoupled from the render | no frame hitches > 50 ms during init after the menu (init happens at the menu) |
| P13-2 | Hit stagger and knockback animation (§11.8) | visible on hits; ram and explosion knockbacks visible |
| P13-3 | Ragdolls with 11 bodies, inheriting pose and impulse, lifecycle and cap (§11.8) | deaths produce ragdolls; the cap is respected per graphics setting |
| P13-4 | Wall fracture chunks per stage, collapse, rubble, dust (§11.8) | wall stage changes visibly shed chunks; the 0 HP collapse is visible |
| P13-5 | All VFX listed in §11.8 | every ability and trap has a visual effect |
| P13-6 | Benchmark scene `?bench=1` and the graphics settings (§11.3) | p95 frame time recorded in PROGRESS.md for Low/Medium/High; High p95 ≤ 16.7 ms on the user's PC, or the settings defaults lowered until it is |

### P14 — Audio and feedback
| ID | Requirement | DoD |
|---|---|---|
| P14-1 | Audio manager with mixer channels and the voice limit (§14.2) | volumes in settings work |
| P14-2 | Music state machine with crossfades | music changes with phases |
| P14-3 | Positional SFX for all combat actions, structures and traps; UI sounds | every SimEvent type with a sound in §14.2 plays it |
| P14-4 | Announcements (text + cue) for every item in §14.2 | each triggers once per occurrence (tests on the announcement reducer) |

### P15 — Menus completeness, settings, tutorial
| ID | Requirement | DoD |
|---|---|---|
| P15-1 | Main menu per design §17 with every entry wired; Rematch flow (§11.1) | every button leads to a working screen |
| P15-2 | Settings: controls remapping with conflict detection and reset (§11.7), mouse sensitivity, graphics presets, audio volumes, persisted | settings survive reload |
| P15-3 | Tutorial with the `TutorialDirector` per §12.4, first-visit prompt, XP grant | an e2e test plays the tutorial using test hooks (`window.__siegeTest`) to the completion screen |
| P15-4 | Error and edge UI: version mismatch, server unavailable, auth expired, matchmaking cancelled, opponent disconnected banner with countdown | each state reachable through a dev flag `?simulateError=<code>` |

### P16 — Balance, performance, release
| ID | Requirement | DoD |
|---|---|---|
| P16-1 | Run `sim:balance` (Hard vs Hard, 400 rounds) and tune values in `balance/` only until the §15.3 targets are met | final report in `reports/` meets the targets; changes listed in DECISIONS.md |
| P16-2 | Server load check: 10 concurrent bot matches on the deployed Worker; tick time and error logs reviewed | average tick ≤ 15 ms; no errors; result in PROGRESS.md |
| P16-3 | Client performance pass (P13-6 targets still met with real assets and audio) | numbers recorded |
| P16-4 | Full manual test checklist (`docs/RELEASE_CHECKLIST.md`): every design-doc section 3–18 mapped to a verifiable item and checked | every item checked or a fix committed |
| P16-5 | Production deploy, Supabase production project configured (Google OAuth redirect URLs, secrets), `README.md` with how to run, deploy and tune | the deployed game works end-to-end: register, matchmaking, ranked match, ELO change, leaderboard, unlock equip |

---

## 18. Clarifications added to the design (traceability)
These fill gaps in the design document. They keep its intent. Each was needed to make the plan implementable.

1. **Fantasy ability selection (design §4.2 "vybírá … fantasy schopnosti"):** in PREP, the attacker picks a loadout of 2 of the 3 abilities. Each activation costs gold (design §6.3).
2. **Listening post (design §10 "věž s odposlechem"):** added as a defender structure type, because the design references it for tunnel detection.
3. **Tunnel reveal effect (design §8.1 "obránce ho může odhalit"):** revealing shows the tunnel path, the underground units and the exit, so the defender can prepare. Underground units cannot be attacked.
4. **Thief in defense (design §9.4 "v obraně skrytě pokládá další pasti"):** on the defender side, Q = Lay Trap and E = Sabotage siege machine. R = Smoke Bomb, and Plant Charge is attacker-only.
5. **RMB per class (design §5.2 "blok / zaměření – podle třídy"):** Knight block, Archer aim, Mage aim reticle, Thief focus (reveals nearby traps).
6. **Freeze Wall (design §8.1):** defined as a temporary +100 % damage taken, a defender stun on the segment and a tower disable.
7. **Surrender (design §13.3 "po jednom kole potvrzení"):** round surrender is allowed any time in battle with a confirmation; match surrender is allowed from round 2 with a confirmation.
8. **Disconnect autopilot (design §13.3):** an Easy-level bot controls the side during the 30 s grace period.
9. **Opponent gold (design §6.4):** shown as the opponent's spent fraction in quarters.
10. **Team colors:** relative to the viewer (own blue, enemy red); cosmetic army colors only on trims and banners, to keep readability (design §16).
11. **Guests:** can play vs bot and private rooms without an account; ranked matchmaking requires login.
12. **Tie-break after round 5 (design §3.2):** implemented as specified (core damage, then P0) even though it cannot occur with 5 rounds.
13. **Hero hotkey:** F toggles hero mode (design §5.2 "stejná klávesa").
14. **Designer rule change (2026-12-02):** (1) humans have no waves: they buy units and command them with orders; bearers ordered onto an outer wall build a ladder, sappers ordered to the tunnel entrance dig; bots keep waves; the incoming banner covers any approaching group of ATT units; the wave repel bounty is replaced by 25 gold per 8 ATT units killed. (2) BATTLE 6 min, +3 min once per round on the first outer wall / main gate destruction; overtime unchanged. (3) Line of sight: AI units, towers and AI heroes only target enemies visible to their side (§5.4, §5.6, §5.7, §6.1, §6.2).

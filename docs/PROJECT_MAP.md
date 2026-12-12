# SIEGE — Project map

> **Audience:** AI agents. Read this **first** to find where things live, so you do not have to read the whole code.
> It is a map, not a spec: for rules and numbers follow the links. If something here is out of date, fix it in the same commit as the code change (see "Keeping this map true").
> Last full check: 2026-12-12 (main after the masons' hut change; repair is worker-driven, DECISIONS 2026-12-12).

## 1. The game in one paragraph

Realtime 1v1 castle siege for desktop browsers. One player attacks (ATT), the other defends (DEF), 5 rounds max with role swap, +1 point per round, match ends at a 2-point lead. Each round: PREP (build) → COUNTDOWN → BATTLE (+overtime). ATT wins by destroying the **core**; DEF wins by surviving the timer. Players command from a top-down RTS view and may jump into a first-person **hero** (knight, archer, mage, thief). The one map is "Black Forest Castle". A bot can play either side. Design: `docs/SIEGE_game_design.md` (Czech).

## 2. Which doc answers what

| Question                                                        | Read                                                       |
| --------------------------------------------------------------- | ---------------------------------------------------------- |
| What is the gameplay intent?                                    | `docs/SIEGE_game_design.md` (Czech; never change intent)   |
| Architecture, sim spec, protocol, server, client, phases P0–P16 | `docs/TECH_PLAN.md` (section index in §3 below)            |
| Economy, production buildings, tech tree, ATT camp              | `docs/CHANGES_v1_1.md` (wins over TECH_PLAN on those)      |
| Map editor and map workshop (editor M1–M2 built, workshop not)  | `docs/MAP_EDITOR_PLAN.md`                                  |
| Unit selection, orders, formations, unit feel                   | `docs/UNIT_CONTROL_v1_2.md` (wins on those)                |
| Why was X decided / changed? (newest at the bottom)             | `docs/DECISIONS.md` — **latest word, wins over all above** |
| What is done, known issues, recent changes                      | `docs/PROGRESS.md` (newest at the bottom)                  |
| UI look (tokens, palette, components)                           | `docs/UI_STYLE.md`                                         |
| Manual release checks                                           | `docs/RELEASE_CHECKLIST.md`                                |
| Asset licenses                                                  | `docs/CREDITS.md`                                          |
| Agent rules                                                     | `CLAUDE.md`                                                |

Precedence when docs disagree: DECISIONS (newest) > UNIT_CONTROL_v1_2 / CHANGES_v1_1 (on their topics) > TECH_PLAN > design doc.
Tip: `grep -n "<keyword>" docs/DECISIONS.md` before touching a mechanic, to learn its latest rules.

## 3. TECH_PLAN section index

§1 tech choices · §2 architecture · §3 repo layout · §4 conventions (units m/s, +X east, +Z south, 20 Hz tick, seeded RNG) · §5 sim spec (5.1 world, 5.2 map, 5.3 nav, 5.4 combat, 5.5 structures, 5.6 ATT specials, 5.7 waves, 5.8 economy, 5.9 commands, 5.10 fog, 5.11 round flow, 5.12 surrender) · §6 balance tables · §7 heroes · §8 network protocol · §9 server · §10 Supabase · §11 client · §12 bot · §13 progression/cosmetics · §14 assets/audio · §15 testing · §17 phases · §18 clarifications.

## 4. Repo layout (workspaces)

```
packages/shared   pure data + types, used by everyone (no DOM, no three)
packages/sim      authoritative simulation, pure TS (no three/react/DOM/Cloudflare)
apps/server       Cloudflare Worker + Durable Objects
apps/client       Vite + Three.js + React
supabase/         migrations 0001–0004 (init, seed, progression, catalog)
tools/            CLI tools (sim-match, sim-balance, sim-scenario, assets, db, smoke/load)
scripts/          Parallax visual checkpoint/diff/replay helpers
e2e/              Playwright specs      assets-src/  raw CC0 packs, generated sources
```

### 4.1 `packages/shared/src` — data and contracts

| Path                                                                                  | What                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `balance/`                                                                            | **Every tunable number.** One file per topic: `units`, `structures`, `buildings` (economy/production/camp/watch tower), `economy`, `siege` (waves, tunnel), `combat`, `movement`, `nav`, `fog`, `heroes`, `abilities`, `bot`, `global` (timings, limits), `ranked`, `client`, `audio`. Snapshot test `balance/__snapshots__` — update it when numbers change |
| `maps/blackforest.ts`                                                                 | The only map: coordinates, zones, routes, wall segments (no stairs since DECISIONS 2026-12-11). `placement.ts` = static placement validity (shared by sim and client ghost). `build.ts` builds grids from the map. `types.ts` has the `Zone` bits                                                                                                            |
| `maps/document.ts`, `rle.ts`                                                          | Map documents (version 2: parametric `MapDef` + optional RLE paint layer), `buildMapDocument`, `bakePaint`. Official maps are registered here                                                                                                                                                                                                                |
| `maps/validate.ts`, `edit.ts`                                                         | `validateMapDocument` (the one validator for editor and server) and pure edit ops (paint terrain, sculpt heights) for the editor                                                                                                                                                                                                                             |
| `balance/maps.ts`                                                                     | `MAP_LIMITS`: size, document size cap, title/description lengths, brush                                                                                                                                                                                                                                                                                      |
| `entityTypes.ts`                                                                      | Lists of unit, structure, building types (the "what exists" list)                                                                                                                                                                                                                                                                                            |
| `commands.ts`                                                                         | Command types a player can send (commander layer)                                                                                                                                                                                                                                                                                                            |
| `protocol/`                                                                           | WebSocket messages (`messages.ts`), snapshot encoding (`snapshot.ts`), fog-filtered `view.ts` (the only state clients/bots get), `ids.ts`, `rooms.ts` (HTTP API shapes, room codes)                                                                                                                                                                          |
| `catalog.ts`                                                                          | Cosmetics/unlock catalog (seeded to Supabase by `tools/gen-catalog-seed.ts`)                                                                                                                                                                                                                                                                                 |
| `formationLayout.ts`, `math.ts`, `rng.ts` (mulberry32), `types.ts`, `ranked.ts` (ELO) | helpers                                                                                                                                                                                                                                                                                                                                                      |

### 4.2 `packages/sim/src` — the game rules

Entry: `index.ts`. One tick = `world/step.ts: stepWorld()` which calls, in order: statuses → construction → economy → purchase queues → nav → spatial hash → fog visibility → waves → unit specials → orders → targeting → melee slots → towers → camp watch → attacks → movement → heroes → tunnel → projectiles → traps → area effects → repairs → cleanup.

| Folder               | What                                                                                                                                                                                                                                                                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `world/`             | `world.ts` (World state, nav updates), `entities.ts` (create entities), `events.ts`, `hash.ts` (determinism hash), `spatial.ts`, `step.ts`                                                                                                                                                                                                               |
| `match/`             | `match.ts` (Match: runs rounds), `flow.ts` (phases PREP/COUNTDOWN/BATTLE/OVERTIME/ROUND_END, roles, score), `commands.ts` (**validates and applies every player command**; start here for "what can a player do"), `eventFilter.ts` (per-player event visibility)                                                                                        |
| `nav/`               | grid (2 layers: ground + wall-walk), `astar`, `flowfield`, `goalFields`, queues. Flow field to core recomputed only on structure changes                                                                                                                                                                                                                 |
| `units/`             | `wallArcher` (defender archer bound to one wall segment), `workers` (masons' hut workers that repair), `movement`, `goalMove` (path-following, detours), `orders`/`orderQueue`/`groupOrder` (RTS orders), `formation`, `collision`, `spawn`, `guards` (DEF guard AI), `specials` (ram/troll on-hit), `ram`, `breach`, `drowning` (units in the moat die) |
| `combat/`            | `targeting`, `attack`, `damage`, `projectiles`, `status`/`statusSystem`, `knockback`, `meleeSlots`, `hooks`                                                                                                                                                                                                                                              |
| `structures/`        | `structures.ts` (HP, blocking, breach→rubble, wall archers die with their wall), `build.ts` (place/construct/sell/move/upgrade), `towers`, `traps`, `repair` (gold per HP; only workers start it), `camp` (ATT camp watch), `pontoon` (pontooner lays a temporary bridge over the moat)                                                                  |
| `economy/`           | `economy.ts` (income, bounties), `queue.ts` (unit purchase queues), `tech.ts` (what production buildings unlock)                                                                                                                                                                                                                                         |
| `waves/`             | `waves.ts` (wave templates, send/redirect/cancel; bots use waves, humans use direct orders), `banner.ts`                                                                                                                                                                                                                                                 |
| `tunnel/`            | sapper tunnel digging and detection                                                                                                                                                                                                                                                                                                                      |
| `hero/`              | `controller.ts` (first-person kinematic controller, shared with client prediction), `abilities`, `update`, `ai` (hero AI when not player-controlled), `state`, `env`                                                                                                                                                                                     |
| `abilities/`         | ATT fantasy abilities (fire rain, freeze wall, summon troll), area effects                                                                                                                                                                                                                                                                               |
| `fog/`               | `visibility`, `reveal`, `view.ts` (builds the fog-filtered view)                                                                                                                                                                                                                                                                                         |
| `bot/`               | `bot.ts` entry, `attBrain`, `defBrain`, `heroBrain`, `builder`, `buildOrders`, `layouts`, `tech`, `perception`, `context`, `headless` (bot-vs-bot)                                                                                                                                                                                                       |
| `scenarios/`         | ASCII-arena scenario runner and suite (`suite.ts`) used by `pnpm sim:scenario` and tests                                                                                                                                                                                                                                                                 |
| `debug/unitDebug.ts` | "why is this unit doing that" explanations (UI `UnitDebug.tsx`)                                                                                                                                                                                                                                                                                          |
| `__tests__/`         | ~55 test files named after the feature (e.g. `gates`, `detour`, `economy`, `fog`, `bot`, `determinism`)                                                                                                                                                                                                                                                  |

### 4.3 `apps/server/src` — Cloudflare Worker

`index.ts` routes `/api/*` and `/ws/*` (rest goes to static client assets). `matchDO.ts` = one Durable Object per match: runs the sim at 20 Hz, runs bots, filters fog per player, writes results. `matchmakerDO.ts` = queue/ELO matchmaking singleton. `auth.ts` verifies Supabase JWTs, `db.ts` talks to Supabase with the service role, `rateLimit.ts`, `env.ts`. Config: `apps/server/wrangler.toml`.

### 4.4 `apps/client/src` — browser

| Folder                            | What                                                                                                                                                                                                                                                                                |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.tsx`, `app/`                | entry, `App.tsx` (screens/routing, dev params), `desktopGate.ts`                                                                                                                                                                                                                    |
| `editor/`                         | Map editor screen at `/` + `/editor` (`EditorView.tsx`, 2D canvas `EditorCanvas.tsx`, local drafts `drafts.ts`); CSS `ui/styles/editor.css`. Playtest opens the game with `?draft=<id>` (`render/GameView.tsx`)                                                                     |
| `net/`                            | `GameSource.ts` interface; `NetworkSource.ts` (online WebSocket); `api.ts`; `interp.ts` (snapshot interpolation)                                                                                                                                                                    |
| `local/`                          | `LocalSimSource.ts` (sim in a Web Worker, offline play, tutorial), `simWorker.ts`, `params.ts` (dev URL params), `netSim.ts`                                                                                                                                                        |
| `game/`                           | `GameClient.ts` (glues source + state + renderer + input), `MatchState.ts` (client copy of the view), `Commander.ts` (RTS commander mode: selection, orders, building), `HeroMode.ts`, `orders`, `selection`, `markers`, `announcer`, `tech`                                        |
| `render/`                         | `GameRenderer.ts` (Three.js scene), `entities/EntityRenderer.ts` (units/structures), `world/` (terrain, castle, forest, props), `fogOfWar.ts`, `overlays.ts` (placement ghost, rings, markers), `heroView.ts`, `GameView/OnlineGameView/BenchView/GalleryView` (React wrappers)     |
| `ui/`                             | React HUD and menus: `Hud`, `TopBar`, `CmdTabs`, `BuildTab` (build panel), `AttPanel`/`DefPanel`, `SelectionPanel`, `Minimap`, `HeroHud`, `MainMenu`, `Matchmaking`, `Account`, `Social`, `Settings`, `TutorialUi`, `Unlocks`; styles in `ui/styles/*.css` (tokens in `tokens.css`) |
| `input/`, `camera/`, `hero/`      | mouse/keyboard mapping, commander camera, hero input prediction                                                                                                                                                                                                                     |
| `assets/`                         | `AssetRegistry.ts` (logical id → model or placeholder), `models.ts` (loads GLBs from `public/assets/manifest.json`), `modelObject.ts`, `boneMap.ts`                                                                                                                                 |
| `fx/`, `audio/`                   | particles, debris, ragdolls (Rapier, cosmetic only); synth + music + cues                                                                                                                                                                                                           |
| `tutorial/`, `settings/`, `auth/` | scripted tutorial, prefs/keybinds, Supabase client                                                                                                                                                                                                                                  |

### 4.5 Assets pipeline

`tools/assets/generate/` generates models in code (`castle/ units/ heroes/ siege/ env/`), `tools/assets/build.ts` optimizes to GLB into `apps/client/public/assets/`. Commands: `pnpm assets:generate`, `pnpm assets:build`. Sources in `assets-src/`. Missing model fallback order: CC0 pack → Meshy (ask user once) → generate in code.

## 5. Key concepts → where to look

| Concept                                               | Where                                                                                                                                                                                                                              |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase/round/score logic                               | `sim/match/flow.ts`, `match.ts`                                                                                                                                                                                                    |
| A player command (buy, place, order, send wave…)      | type in `shared/commands.ts` → handled in `sim/match/commands.ts`                                                                                                                                                                  |
| Placement rules (where can I build)                   | `shared/maps/placement.ts` (static) + `sim/structures/build.ts` (dynamic); zones in `maps/types.ts` `Zone`; zone sizes `balance/structures.ts` `PLACEMENT_ZONES`; ATT forward/forest zone in `maps/blackforest.ts`                 |
| Economy buildings, production buildings, tech unlocks | numbers `balance/buildings.ts`; logic `sim/economy/tech.ts`; UI `ui/BuildTab.tsx`                                                                                                                                                  |
| Unit stats and counters                               | `balance/units.ts` (`UNIT_STATS`, `VS_TYPE_MULT`)                                                                                                                                                                                  |
| Structure HP/cost/damage                              | `balance/structures.ts` (`STRUCTURE_STATS`)                                                                                                                                                                                        |
| Walls/gates breaking, rubble, repair                  | `sim/structures/structures.ts`, `repair.ts`, `units/workers.ts` (masons' hut workers), `units/breach.ts`                                                                                                                           |
| Water/moat, forest speed, pontoon bridge (`PONTOON`)  | `balance/movement.ts`, `balance/siege.ts`, `sim/structures/pontoon.ts`, `sim/units/movement.ts`, map in `blackforest.ts`, terrain in `render/world/terrain.ts`                                                                     |
| Tunnel (ATT special)                                  | `balance/siege.ts`, `sim/tunnel/`                                                                                                                                                                                                  |
| Hero classes and abilities                            | `balance/heroes.ts`, `sim/hero/` (see TECH_PLAN §7)                                                                                                                                                                                |
| Bot behaviour and difficulty                          | `sim/bot/`, `balance/bot.ts`                                                                                                                                                                                                       |
| Fog of war                                            | `sim/fog/`, `balance/fog.ts`, client `render/fogOfWar.ts`                                                                                                                                                                          |
| What the client receives each tick                    | `shared/protocol/snapshot.ts`, `view.ts`                                                                                                                                                                                           |
| Map documents, paint layer, map validation, editor    | `shared/maps/document.ts`, `validate.ts`, `edit.ts`, `apps/client/src/editor/`                                                                                                                                                     |
| Accounts, ELO, stats, unlocks                         | `supabase/migrations/`, `apps/server/src/db.ts`, `shared/ranked.ts`, `catalog.ts`                                                                                                                                                  |
| Adding a new unit/building end to end                 | `entityTypes.ts` → `balance/*` (stats; snapshot test) → `sim/*` behaviour → `protocol` if new field → `tools/assets/generate` model + `AssetRegistry` id → `ui/BuildTab` / panels → test in `sim/__tests__` → DECISIONS + PROGRESS |

## 6. Running and checking

| Command                                                                            | Use                                                                                                                                       |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev:client` then open `http://localhost:5173/?dev=local&bot=medium&side=att` | offline match vs bot in the browser (params in `local/params.ts`: `bot`, `side`, `seed`, `fast`, `hero`, `autopilot`, `shot`, `latency`…) |
| `pnpm dev`                                                                         | client + Worker (online)                                                                                                                  |
| `pnpm check`                                                                       | typecheck + lint + test + build — **must pass before finishing**                                                                          |
| `pnpm check:fast`                                                                  | typecheck + lint + test without build (quick loop while working)                                                                          |
| `pnpm test` / `pnpm e2e`                                                           | Vitest / Playwright                                                                                                                       |
| `pnpm sim:match`, `sim:balance`, `sim:scenario`                                    | headless bot match, balance batch (`reports/`), sim scenarios                                                                             |
| `pnpm net:smoke`, `load:check`, `mm:smoke`, `db:test`                              | online/server checks                                                                                                                      |

## 7. Current state (verify in PROGRESS.md; it changes often)

- Phases P0–P16 and later change packs (v1.1 economy/tech, v1.2 unit control) are built; `docs/PROGRESS.md` ends with dated "Fix/Change/Feature" notes — read the last ~60 lines for recent work.
- Known weak spots are listed as "Known issue" lines in PROGRESS.md (e.g. bots do not build watch towers; some unit-stuck edge cases).
- **In flux when this map was written** (other work in progress; check DECISIONS/PROGRESS for the latest): ladders, the siege tower and the Great Workshop are removed and the ATT build belt `Zone.ATT_BELT` is done, DECISIONS 2026-12-11; water killing units; the pontooner (bridge over the moat) is the first of the new units.

## 8. Keeping this map true

When you add, move, rename or remove a folder, a major file, a command or a core mechanic, update the matching row here in the same commit. Keep it a map: one line per thing, link instead of copying numbers. Do not paste balance values here.

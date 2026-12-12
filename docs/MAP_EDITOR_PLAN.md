# SIEGE — Map editor and map workshop plan

> Status: **plan only, nothing implemented.** Written 2026-12-12 against `main` at `23688a3`.
> Scope: a map editor in the browser and a workshop where players publish and play each other's maps.
> Rules: gameplay intent stays in `docs/SIEGE_game_design.md`. Numbers go into `packages/shared/src/balance/`.
> Later decisions in `docs/DECISIONS.md` win over this plan.

## 0. Goals and non-goals

**Goals**

- Anyone can draw a castle map in the browser (terrain, moat, forest, rings, gates, routes, zones, spawns) and playtest it against a bot in one click.
- A logged-in player can publish a map to the workshop. Everyone can browse, play and like maps.
- The sim, the server and the client all read the same map format and the same validator.

**Non-goals for v1**

- Freeform wall segments, custom structures or unit placement. The editor changes the parameters that `buildMap` already uses.
- Scripting, custom units, custom art or Meshy models.
- Co-editing, paid maps, star ratings (likes only), ranked play on workshop maps.
- Maps of other sizes. The grid is 256 × 256 m (`TECH_PLAN` §4), fixed.

## 1. Current state (what the plan builds on)

| Piece                                                                                                          | Where                                                     | Relevance                                                             |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------- |
| `MapDef`: parametric description of the castle (hill, moat, rings, gates, routes, zones, spawns, tunnel exits) | `packages/shared/src/maps/types.ts`, `blackforest.ts`     | The format the editor edits. One official map today                   |
| `buildMap(def)` derives all grids (cell flags, zones, rings → wall segments, nav inputs)                       | `packages/shared/src/maps/build.ts`                       | The editor reuses it. Nothing is hand-drawn cell by cell yet          |
| Map registry by id `getBuiltMap(mapId)`                                                                        | `packages/shared/src/maps/index.ts`                       | Works for official maps only. Workshop maps must be passed in as data |
| `mapId` in the protocol and in the sim config (`world.ts` defaults to `'blackforest'`)                         | `shared/protocol/messages.ts`, `sim/world/world.ts`       | Extended, see D2                                                      |
| `matches` table has no map column                                                                              | `supabase/migrations/0001_init.sql`                       | Migration 0005 adds it                                                |
| Per-connection rate limiter                                                                                    | `apps/server/src/rateLimit.ts`                            | Reused for publish and like limits                                    |
| Service-role Supabase access, JWT auth                                                                         | `apps/server/src/db.ts`, `auth.ts`                        | Reused for the workshop API                                           |
| Offline sim in a Web Worker                                                                                    | `apps/client/src/local/LocalSimSource.ts`, `simWorker.ts` | Used for editor playtest. Takes the map document as input             |
| Desktop-only gate                                                                                              | `apps/client/src/app/desktopGate.ts`                      | The editor is desktop-only too                                        |

## 2. Decisions taken in this plan

**D1 — Map document format (`MapDocument`, version 2).** A JSON document that is pure data:

```
MapDocument = {
  format: 'siege-map', formatVersion: 2,
  meta: { title, description, author?: userId, createdFrom?: mapRef },
  def: MapDef,                 // the parametric layout, same type as blackforest.ts
  paint?: {                    // optional freeform overrides, applied after buildMap
    heightRle?: string,        // Int16 heights in cm, run-length encoded, base64
    cellRle?: string           // one uint8 per cell (MOAT/FOREST/BRIDGE/…), RLE, base64
  }
}
```

- `def` keeps the current meaning, so the official map is a `MapDocument` with no `paint`.
- RLE keeps a flat map small. The size limit is 256 KB of canonical JSON per document (balance constant `MAP_LIMITS.maxDocumentBytes`).
- `formatVersion` is checked on load. `migrateMapDocument(doc)` upgrades older versions. Version 1 is the code-only `MapDef` and is never stored.
- Paint can only set cell flags and heights. It cannot make a cell that `buildMap` marks `STATIC_BLOCKED` walkable, and it cannot move rings. This keeps the derived invariants (wall segments, keep, core) intact.

**D2 — The sim receives the map, the registry only names official maps.** `SimConfig` gets `map: MapDocument` (or the built map). `mapId` in the protocol becomes a `mapRef`:

```
mapRef = { kind: 'official', id: 'blackforest' } | { kind: 'workshop', id: uuid, version: number }
```

- The sim never fetches anything. Determinism holds: the same document and seed give the same match.
- A match pins the document it started with. The MatchDO stores the document hash and version at match creation, and the `matches` row stores `map_id` and `map_version`.

**D3 — The editor is a route inside the client.** `/editor` is a lazy-loaded React screen in `apps/client/src/editor/`. The Worker's SPA fallback already serves it. It has:

- a top-down 2D canvas for painting and dragging (the same `buildMap` output the sim uses),
- a 3D preview that reuses `GameRenderer` from P6,
- a side panel for parameters (rings, gates, routes, zones, spawns, hill, moat, forest),
- undo and redo as a stack of immutable `MapDocument` snapshots (small, so no diff logic).

No separate editor app. The client already has the renderer, the UI kit and the sim worker.

**D4 — One validator for the editor and the server.** `validateMapDocument(doc)` lives in `packages/shared/src/maps/validate.ts`. It is pure and has no DOM or Cloudflare APIs. It returns `{ errors, warnings }`.

Errors (block publishing):

- format and version are known, size limit is kept, all coordinates lie in `[0, 256)`;
- `attackerSpawn` and `defenderSpawn` are on walkable ground outside the moat;
- the core lies inside the inner ring; every `tunnelExits` cell lies inside the keep;
- every route starts in the deploy zone and reaches within 5 m of the outer wall;
- the defender core is reachable from the deploy zone on the ground layer (the sim's A* run once in the validator; cost is one nav build).

Warnings (publish allowed): a route that crosses the moat only at the bridge, empty build zones, a moat that cuts the forest into islands.

Thresholds go into `balance/maps.ts`.

**D5 — Workshop storage: Postgres `jsonb`, thumbnails in Storage.** Migration `0005_workshop.sql`:

```sql
create table public.maps (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  title text not null check (char_length(title) between 3 and 40),
  description text not null default '' check (char_length(description) <= 500),
  document jsonb not null,            -- MapDocument, validated by the Worker
  version int not null default 1,
  status text not null default 'published' check (status in ('published','hidden','deleted')),
  plays int not null default 0,
  likes int not null default 0,
  created_at timestamptz default now(), updated_at timestamptz default now());
create table public.map_likes (map_id uuid references maps on delete cascade,
  user_id uuid references profiles on delete cascade, primary key (map_id, user_id));
alter table public.matches add column map_id uuid null references public.maps on delete set null,
  add column map_version int null;
```

- RLS: `select` on `maps` where `status = 'published'`, or own rows. Writes go through the Worker with the service role, as in §10.1 of `TECH_PLAN`.
- Thumbnails (128 × 128 PNG, rendered by the editor at publish time) go to a Storage bucket `map-thumbs`, public read, owner-only write. Optional in M4.

**D6 — Workshop API in the Worker.** Routes go next to the existing `/api/*` routes:

| Route                                             | Auth  | Purpose                                                                      |
| ------------------------------------------------- | ----- | ---------------------------------------------------------------------------- |
| `GET /api/maps?sort=new\|popular\|top&q=&cursor=` | none  | list published maps                                                          |
| `GET /api/maps/:id`                               | none  | one map with the document                                                    |
| `POST /api/maps`                                  | login | create and publish; the Worker runs `validateMapDocument` and rejects errors |
| `PUT /api/maps/:id`                               | owner | new version; the Worker validates again and bumps `version`                  |
| `DELETE /api/maps/:id`                            | owner | soft delete (`status = 'deleted'`)                                           |
| `POST /api/maps/:id/like`                         | login | one like per user, toggles                                                   |

Limits (`balance/maps.ts`): 10 publishes per user per day, rate limiter per connection for like.

Editing a published map is a new version. Matches keep the version they started with (D2).

**D7 — Playing workshop maps.**

- `POST /api/bot-match` and private rooms accept an optional `mapRef`. Default is the official map.
- Workshop maps are **unranked** (user decision Q1). The ranked queue accepts official maps only. Logged-in players get stats and XP as in a private room.
- The `plays` counter goes up when a match with that map starts.
- A hidden or deleted map cannot start new matches. Running matches continue.

**D8 — Moderation.**

- There is **no reporting feature** (user decision Q3). No report route, no report table, no auto-hide.
- Title and description go through a word filter. If no blocklist exists yet, M3 creates it in `packages/shared/src/moderation.ts`.
- Takedown is manual: the owner deletes their own map (D6), and the operator can set `status` in the Supabase dashboard.
- The `status` value `hidden` stays in the schema for manual takedown only.

**D9 — Guests.** Guests can open the editor, playtest, and use local drafts and JSON import and export. Guests can browse and play workshop maps. Publish and like need login (Q2).

**D10 — Local drafts.** Drafts live in IndexedDB (`siege-maps` database, one store). Autosave after 2 s of inactivity. Export and import use the JSON file format from D1. Import runs `migrateMapDocument` and `validateMapDocument` and shows errors before opening.

## 3. Requirements and phases

Each requirement gets a commit `P<n> <REQ-ID>: …` in the same style as the rest of the repo. Map work lives in its own track, `M`, so it does not disturb the `P` numbering in `TECH_PLAN` §17. The tracks can run in parallel. The order below is the recommended order.

### M1 — Format, validator, sim wiring (shared + sim, no UI)

- **ME-1** `MapDocument` types, `migrateMapDocument`, canonical JSON with a size check. Official `blackforest` becomes a `MapDocument` in code (no behaviour change; snapshot test on `buildMap` output stays the same).
- **ME-2** RLE codec for heights and cell flags in `packages/shared/src/maps/rle.ts`, with round-trip tests.
- **ME-3** Sim takes the built map through its config. `getBuiltMap` stays for official maps. Determinism test: same document and seed give the same hash.
- **ME-4** `validateMapDocument` with the error and warning list (D4), unit tests for each rule, and a fuzz test that random valid edits never crash `buildMap`.

Done when: a workshop-style document (not `blackforest`) runs a headless bot match via `pnpm sim:match --map <file>`.

### M2 — Editor (client only, local)

- **ME-5** `/editor` route, layout, top-down 2D canvas with pan and zoom, paint tools (moat, forest, bridge, no-build, height brush, smooth, flatten).
- **ME-6** Parameter tools: drag the rings and gates, move route waypoints, draw zones (rectangles), place spawns, tunnel exits, hill and moat width.
- **ME-7** 3D preview through `GameRenderer`, toggle with the top-down view.
- **ME-8** Validation panel (live, debounced) and "Playtest": starts `LocalSimSource` with the draft and a bot, in a new tab or an overlay.
- **ME-9** Undo and redo, IndexedDB drafts (D10), JSON import and export.

Done when: a new user can make a map with a moat, a forest and a gate on the west side, playtest it against the medium bot, and export it.

### M3 — Workshop backend

- **ME-10** Migration `0005_workshop.sql` (D5), RLS policies tested in `tools/db-integration.mjs`.
- **ME-11** Worker routes (D6), limits, rate limiting, word filter (D8). Server-side validation runs on every write.
- **ME-12** `mapRef` in `POST /api/bot-match` and private rooms, MatchDO loads and pins the document (D2, D7). Unit test: the match result has `map_id` and `map_version`, and the ranked queue rejects workshop maps.

Done when: a test user publishes via the API, a second test user starts a bot match on that map, and the `matches` row has the map id.

### M4 — Workshop UI

- **ME-13** Workshop screen in the main menu: list with sort and search, detail with description, author, plays and likes, buttons Play, Like, Fork (copies the document into the user's drafts), Edit (own maps only).
- **ME-14** Thumbnails generated at publish time and shown in the list (optional, can be cut without affecting the rest).

Done when: the flow "publish in editor → see in list → play" works on a clean account, with Playwright coverage in `e2e/workshop.spec.ts`.

## 4. Impact on the existing plan

- `TECH_PLAN` §5.2 stays the description of the official map. `MapDef` in code is still its source of truth. Nothing in the sim changes except the config input (ME-3).
- `apps/server` gets the workshop routes. No change to the room or match routes except the optional `mapRef`.
- Migration numbering: `0005_workshop.sql` is the next free number after `0004`.
- `PROJECT_MAP.md` gets a row for this document (section 2) and for `maps/validate.ts`, `maps/rle.ts`, `apps/client/src/editor/` when they exist.

## 5. Open questions for the user

Answered by the user (2026-12-12):

- **Q1 — Ranked on workshop maps?** No. Only official maps count for ELO.
- **Q2 — Who may publish?** Only logged-in players. Guests can play and export.
- **Q3 — Reports?** No reporting feature at all. Takedown is manual (D8).

Everything else in this plan was decided here and is logged in `docs/DECISIONS.md`.

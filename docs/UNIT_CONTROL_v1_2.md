# SIEGE – Unit Control Spec v1.2 (selection, movement, orders, combat)

Audience: the Claude Code AI that builds the game. Language: English. Repo copy: `docs/UNIT_CONTROL_v1_2.md`.
Reference for _feel_: Beyond All Reason (BAR) / Spring RTS. We copy the feel (responsive orders, units that never freeze, attack-move, queues, formations, control groups, readable feedback), not the content.

This document extends `docs/TECH_PLAN.md` and `docs/CHANGES_v1_1.md`. If it conflicts with them on selection, movement, orders or unit combat, **this document wins**. Log every deviation in `docs/DECISIONS.md`.

---

## 0. Why this exists and ground rules

Observed problems: units cannot reach a point, units get stuck on each other / on gates, behaviour looks buggy, and nobody (user or AI) can tell _why_ a unit is doing what it does.

Ground rules:

1. **Never freeze, never be silent.** Every unit is always in a known state and the player can see it (§9 debug overlay, §8 feedback). A unit that cannot finish an order must end it explicitly (`blocked`), not idle forever.
2. **One pathfinder, one order system.** Extend the existing nav grid / flow-field code in `packages/sim`. Do not write a second pathfinder. Bots issue the same orders through the same `PlayerView` command API as humans.
3. **Deterministic.** Everything is in `packages/sim`, fixed step 20 Hz, no `Math.random`, no wall-clock, iteration in unit-id order. Same seed + same commands = same state hash.
4. **All numbers** live in `packages/shared/src/balance/movement.ts` and `.../combat.ts` (new files if missing). Values below are starting defaults.
5. **Free-plan budget still holds** (TECH_PLAN §9.5): one group order = one message (unit-id list + params), never one message per unit. Formation slots are computed by the server from order params.
6. **The AI cannot see the game.** Therefore every phase ships headless scenario tests with numeric pass criteria (§10) and the text/ASCII report tool. "Looks fine" is not a result.
7. Workflow as before: one phase per chat, work only on `main`, `pnpm check` green before push, update `docs/PROGRESS.md`, token rules in `CLAUDE.md` apply.

**Sequencing.** Bots depend on orders and movement. Run U1–U4 **before** C3 (bot) and C5 (balance) if C3 has not started. If C3 is already done, run U1–U6 afterwards and then re-run the C5 balance pass; the bot must be switched to the new order API in U2-6.

---

## 1. Concepts

- **Unit class tags** (from balance data, not hard-coded names): `melee`, `ranged`, `siege`, `support`, `hero`. Formation order and targeting priority use these tags.
- **Order**: a command with a target (point, unit, or none), a type (§3) and a `queue` flag.
- **Order queue**: per unit, max 16 orders. Orders are issued per _group_ but stored per unit.
- **Stance** (per unit, set per group): fire state (`holdFire` / `returnFire` / `fireAtWill`, default `fireAtWill`) and move state (`holdPosition` / `maneuver` / `roam`, default `maneuver`).
- **Unit physics values** (per unit type): `radius`, `maxSpeed`, `accel`, `decel`, `turnRate`, `mass`, `pushPriority`.

---

## 2. Movement (sim)

### 2.1 Requirements

M1. **Path following** uses the existing flow-field/nav grid. Fields are computed per _goal cell_ (not per unit), cached while the passability version is unchanged, shared by every unit going to that goal, and built lazily with a per-tick CPU budget (`pathBudgetCells` per tick). Requests over budget wait in a FIFO; units with no field yet keep moving straight toward the goal for at most 0.5 s, then wait (state `waitingPath`, visible in debug).

M2. **Steering** = flow-field direction + separation from neighbours (spatial hash) + obstacle avoidance (walls/gates/buildings). Direction changes are rate-limited by `turnRate` and use hysteresis so units do not zig-zag at field cell borders. Speed follows `accel`/`decel`; units slow when about to reach the goal and when the unit ahead is slower.

M3. **Collision.** Units are discs with `radius`. After each move step a soft-collision pass separates overlapping units. Overlap at rest must be ≤ 20 % of radius.

M4. **Pushing (BAR-style).** A moving unit pushes idle/arrived units of lower-or-equal `pushPriority` out of its way (they step aside and then stay put). Units with `holdPosition` and units that are attacking are never pushed. Heavier `mass` pushes lighter. Pushed units never get pushed into walls or off the nav grid.

M5. **Destination spreading.** On a group order the server assigns every unit its **own goal slot** around the target point (spiral packing by unit radius, deterministic by unit id; for formations see §4). Units never all try to stand on the same cell. Slots are re-validated when a unit arrives: if the slot is occupied by a stopped unit, the arriving unit takes the nearest free spot within 6 m and the order completes.

M6. **Unreachable target.** If the target point is not walkable or not reachable, resolve it to the nearest reachable point at order time and flag the order `approx`; the marker is drawn at the resolved point. Never accept an order that silently does nothing.

M7. **Group speed.** For multi-unit move orders units match the speed of the slowest selected unit (so a group arrives together). Toggle per order (`fullSpeed`); default on for Move, off for Fight (§3).

M8. **Stuck handling (mandatory ladder).** Each moving unit tracks progress over a 1.5 s window. If progress < 25 % of expected:

1. sidestep (lateral nudge toward the freer side),
2. re-path with neighbouring blocking units treated as temporary obstacles for 2 s,
3. if still no progress after 3 s total: accept the current position as arrival, end the order with result `blocked`, emit an event (shown in debug overlay and in the test report).
   A unit never stays in `moving` state without progress for more than 3 s.

M9. **Dynamic obstacles.** When walls/gates/buildings are built, destroyed, opened or closed, the passability version increments; affected fields are invalidated and units re-path within 10 ticks (0.5 s). Gate rules from CHANGES_v1_1 (who may pass) stay unchanged and are expressed as per-team passability.

M10. **Chokepoint behaviour.** At gates/breaches units queue naturally: no unit may turn around because the crowd is dense; the field direction is kept, speed drops. Throughput through a 3 m opening must be ≥ 1.5 units/s for infantry-size units (test S2).

M11. **Facing.** Units face their movement direction; while attacking they face the target (turn speed limited by `turnRate`). A unit that is blocked while turning must still finish the turn (no spinning in place > 1 s).

### 2.2 Done when (U1)

Scenarios S1–S6 and S10 of §10 pass, baseline numbers of the _old_ behaviour are recorded in `docs/DECISIONS.md` first, debug overlay exists (§9), perf budget of §10 met.

---

## 3. Orders (sim + protocol)

| Order                   | Key (default)                            | Behaviour                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Move**                | right-click ground                       | Go to point/slots. Ignores enemies on the way (does not stop to shoot unless `roam` stance + `fireAtWill` and the unit can attack while walking, `ranged` only).                                                                                                                                                                                                |
| **Fight** (attack-move) | `A` then left-click, or `A` + right-drag | Go to point; **engage any enemy that enters acquisition range on the way**, kill it, then **resume the path** to the original point. If attacked by something it cannot reach (e.g. archer on wall), it follows the target-selection rules (§6) and never gets stuck in the engage state (§6 leash). Units with higher speed do not run ahead (group speed on). |
| **Attack**              | right-click enemy                        | Chase and attack that specific unit/building. Ignores other targets while the target lives (focus fire). If target dies, continue with the queue; if queue empty, fall back to Fight-in-place (idle auto-target).                                                                                                                                               |
| **Patrol**              | `P` then click one or more points        | Fight-move between points, loop forever (queue loop flag).                                                                                                                                                                                                                                                                                                      |
| **Guard**               | `G` + right-click friendly               | Follow the unit (hold formation offset 3 m behind), attack what attacks the guarded unit. If the guarded unit dies, order ends.                                                                                                                                                                                                                                 |
| **Hold position**       | `H`                                      | Stance `holdPosition`: do not move, attack only in range, never chase, not pushable. Toggle.                                                                                                                                                                                                                                                                    |
| **Stop**                | `S`                                      | Clear queue, stop moving, keep stance.                                                                                                                                                                                                                                                                                                                          |
| **Retreat to point**    | `R` + click (optional, P2)               | Move that ignores enemies and is allowed to turn away; units do not stop to fight. Same as Move but with `noFire` while moving.                                                                                                                                                                                                                                 |

Rules:
O1. **Queue**: holding `Shift` while issuing appends to the queue; without `Shift` the queue is replaced. The queue is executed FIFO; the current order is shown first.
O2. **Orders are validated server-side** (ownership, range of the player's mode, unit exists, queue length). Invalid → rejected with a reason code; the client shows the reason in the status line.
O3. **Acknowledge**: every command carries a client sequence number. The server's next delta contains `ack(seq)` and, for each unit, its current order id/type and state. The client shows a local marker instantly and confirms/corrects on ack (§8).
O4. **Order result events**: `done`, `blocked`, `targetDead`, `cancelled`. Used by the bot, tests and the debug overlay.
O5. **Stances** are separate commands (`setStance`), apply to the selection, persist across orders.
O6. Hero mode: the controlled hero uses its own input path (unchanged). Non-hero units keep following their orders/stance while the player is in hero mode. In commander mode the commander issues all orders above.
O7. **Bots** use exactly these commands via `PlayerView`; the bot's internal "waves" (CHANGES_v1_1) are implemented as Fight orders to a rally point, not as special movement.
O8. Protocol: add `CmdOrder{seq, unitIds|groupId, type, target, queue, fullSpeed, formation?}` and `CmdStance`. Bump the protocol version, keep msgpack; unit lists > 8 ids use a compact id-range encoding. Per-unit order state is part of the delta only when it changes.

### 3.1 Done when (U2)

Every order in the table works in the sim tests and in the bot; scenarios S7, S11, S12 pass; protocol round-trip tests pass; old orders are removed or mapped, no dead code.

---

## 4. Formations

F1. **Line drag** (BAR style): right-mouse drag draws a line; units are spread evenly along it and face perpendicular to it (toward the side of the drag direction's left normal by default; mirrored if the drag is made from right to left). A short click (< 8 px drag) is a normal point order.
F2. **Role ordering**: along the line, `melee` front, `ranged` behind, `siege`/`support` last. Within a role, units keep their current relative left-right order (so units don't cross each other). Computed on the server from `formation{p0,p1,depth}`.
F3. **Depth**: if the line is too short for the number of units, extra ranks are added behind (rank spacing 2×radius). Max 4 ranks.
F4. **Keep formation while moving** (optional per order `keepFormation`, default on for Move): the group moves as a rigid block slot-to-slot with group speed; slots are recomputed only at the end (units may deviate for obstacles and rejoin). Flow-field guidance is toward each unit's own slot.
F5. **Presets** (hotkey cycles while a group is selected and a drag is in progress): `line` (default), `column` (for gates/corridors: 2 wide), `box` (siege protection: melee ring, ranged inside). Preset is a parameter of the order, no persistent formation state.
F6. **Fight with formation**: engaged units break formation to fight and the rest continue; after combat they walk to their slots (never stand idle at the fight location).
F7. Formation slots outside walkable cells are moved to the nearest walkable cell; never refuse the order.

### 4.1 Done when (U3)

Scenario S9 passes, the three presets are drawn by the client during the drag as a ghost (§8), and the bot uses `line` for defender defence lines and `column` for attacker gate pushes.

---

## 5. Selection and control groups (client)

S1. **Click** selects one own unit; **drag box** selects all own units in the box (units only; buildings only if no unit is in the box). `Shift` adds/toggles, `Ctrl` removes.
S2. **Double-click** a unit selects all own units of the same type on screen. `Ctrl+click` does the same per BAR convention if it does not conflict with existing bindings (log the decision).
S3. **Select all idle** (`.` default) and **select all army** (`Ctrl+A` default). Idle = no order and not attacking.
S4. **Control groups 0–9**: `Ctrl+N` assigns, `N` recalls, double-tap `N` recalls and centres the camera, `Shift+N` adds to the group. A dead unit is removed from the group. Groups persist for the round.
S5. **Select by role**: `Ctrl+1..` is _not_ used (conflicts with groups); instead a small role filter on the selection panel (melee / ranged / siege) toggles which roles in the current selection receive orders.
S6. Selection panel: icons grouped by type with counts, click an icon to narrow the selection to that type, right-click to remove it. Shows the _current order_ of the group (icon + text).
S7. Key defaults must be resolved against the current key map (TECH_PLAN P15 remapping system). Existing bindings win unless they make a listed action impossible; every change is logged in `docs/DECISIONS.md` and all keys stay remappable. Camera movement must never collide with order keys (WASD-style camera with `A`=attack-move conflicts → default attack-move to `Q` if camera uses `A`, and show the actual key in the UI).
S8. All selection logic works on world positions via projected unit screen positions; box select is tested in Playwright on a deterministic frame.

### 5.1 Done when (U5-1…U5-3)

Playwright covers: box select, shift add, double-click type select, control-group assign/recall, select idle. Selection works with ≥ 150 units without frame drop (< 1 ms per selection op).

---

## 6. Combat behaviour (sim)

C1. **Acquisition**: each unit scans every 5 ticks (staggered by unit id) within `acquireRange` (≥ attack range, default 1.3×). Targets must be in line of sight (existing LoS rules) and visible to the unit's team (fog rules as in the design).
C2. **Target priority** by attacker class (balance data, per tag): ranged prefers units that can hit it > any unit > siege > buildings; melee prefers the nearest unit > gate/wall in its way; siege prefers gates > walls > towers > units. Ties: nearest, then lowest id. A unit never switches target more than once per 1 s unless the target died or became invalid (no flicker).
C3. **Engage / leash**: an idle or Fight unit chases a target at most `leash` metres from where it started engaging (default 12 m; 0 for `holdPosition`; unlimited for explicit `Attack`). After the target is gone or beyond leash it returns to its order (Fight) or its idle spot, not to "nowhere".
C4. **Melee engagement slots**: a target has up to N attack slots around it (N from target radius and attacker radius, ring). Attackers claim the nearest free slot; attackers without a slot wait at ≤ 3 m and re-try every 0.5 s or retarget to another enemy. Prevents the "pile behind the front unit" jam.
C5. **Ranged**: stop at `attackRange × 0.9`, no kiting by default. Archers on walls are fixed. Ranged units must have clear LoS or move to get it (max 6 m sidestep), otherwise retarget.
C6. **Attack timing**: windup → release → backswing, all in ticks from balance data. Moving while in windup is not allowed; a unit may cancel _before_ release if its target dies. Projectiles are simulated with travel time and hit the target's position at arrival (miss is possible if the target moved out of the hit radius; hit radius from balance data). Melee hits at release.
C7. **No friendly fire**; area damage only damages enemies (exception: none).
C8. **Idle auto-engage**: idle units with `fireAtWill` attack anything in acquire range; with `returnFire` only after being hit; with `holdFire` never (still follow orders).
C9. **Retreat/flee** is not automatic (no morale) unless it already exists in CHANGES_v1_1.
C10. Events for the client: `attackStart`, `hit`, `kill`, with positions and ids, in the delta, for sound/particles/flash (no extra messages beyond the existing batching).

### 6.1 Done when (U4)

Scenarios S7, S8, S13 pass; no combat test leaves a unit in `engaging` without an attack for > 2 s (checked by a test invariant that runs in _every_ sim test).

---

## 7. Interaction with the economy / buildings

- Orders cost nothing. Production queues (CHANGES_v1_1) spawn units at the building rally point; **rally point** is an order (`Move`/`Fight`, set with right-click on the ground while a production building is selected). Spawned units execute it immediately.
- Camp protection, ×0.4 base-zone damage and gate repair rules are unchanged; the combat code above must call the same damage function.

---

## 8. Client feedback and smoothness

K1. **Immediate local feedback** on any command (≤ 1 frame): a marker at the target (Move = green ring, Fight = red ring, Attack = red crosshair on the target, Patrol = yellow, Guard = blue), plus a unit acknowledge sound. If the server rejects it or resolves `approx`, the marker moves/turns grey and the status line shows the reason.
K2. **Order lines**: while units are selected, draw thin lines from each unit (or group centre if > 20 units) through its queue; `Shift` held shows all queued orders. Colours as in K1.
K3. **Formation ghost** while right-drag: translucent slots with unit-role icons (§4 F1–F5).
K4. **Selection rings** sized by unit radius; health bar visible when damaged or selected or when `Alt` is held; bar colour by team.
K5. **Smooth motion**: render positions with interpolation between the two latest snapshots (render delay 100 ms in commander mode); positions are additionally smoothed with a per-unit critically-damped filter so correction jumps never teleport (> 3 m jumps snap, everything else glides). Facing is interpolated with `turnRate`.
K6. **Combat readability**: attack animations follow windup/release; projectile meshes follow the sim projectiles; hit flash 80 ms; death animation 400 ms; no damage numbers by default (toggle).
K7. **Cursor** changes by action: normal, move, attack-move, attack (over enemy), guard, invalid.
K8. **Order feedback in panel** (S6) always shows what each selected group is doing: `Moving`, `Fighting`, `Attacking <target>`, `Waiting for path`, `Blocked`, `Idle`.
K9. **Minimap** (if present) shows move/attack pings for 1.5 s.
K10. Frame budget: selection, order lines and ghost together ≤ 2 ms per frame at 150 selected units on the bench scene (`/?bench=1`).

---

## 9. Debug and diagnosis tooling (needed first)

D1. **Debug overlay** (`F3` or `?debug=units`), client-side, reads real sim state from the snapshot/`PlayerView` (no private info in production builds of ranked matches: disabled unless the match is private/bot/practice):

- per unit: id, state (`idle/moving/waitingPath/engaging/attacking/blocked`), current order, target id, speed;
- path/field direction arrow per selected unit, goal slot as a small cross, attack slot as a small circle;
- nav grid blocked cells (red), passability version number, number of cached fields, path budget usage;
- list of the last 20 `blocked` / stuck events with unit id and position (click → camera jumps there).
  D2. **`pnpm sim:scenario <name> [--seed N] [--ascii] [--json]`**: runs a named scenario headless and prints a text report: result, per-unit arrival times, stuck events, ASCII map snapshot at start / every 5 s / end (`.` free, `#` blocked, letters = units by team). The AI uses this to _see_.
  D3. **Replay** of a failing scenario: `--json` writes the full command log + seed so a failure can be re-run exactly.
  D4. **Invariants** checked on every tick in all sim tests (cheap, enabled in test builds only): no unit inside a blocked cell, no overlap > 40 % radius for longer than 1 s, no `moving` unit without progress for > 3 s, no `engaging` unit without attack for > 2 s, order queue never > 16.

---

## 10. Scenario suite (`packages/sim/test/scenarios/`) and budgets

All scenarios are deterministic (fixed seeds) and run in Vitest. Defaults: infantry radius 0.5 m, speed 5 m/s unless the balance file says otherwise.

| ID  | Scenario                                                 | Pass criteria                                                                                                                           |
| --- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | 40 units, Move 60 m over open ground                     | all arrive; time ≤ 1.15 × dist/slowestSpeed + 2 s; overlap at rest ≤ 20 % radius                                                        |
| S2  | 30 units through one 3 m gate                            | all pass; throughput ≥ 1.5 units/s; no `blocked`; max wait of any unit ≤ 25 s                                                           |
| S3  | two groups of 20 swap sides in a 12 m corridor           | both finish ≤ 2× straight time; no deadlock; ≤ 2 `blocked` events                                                                       |
| S4  | target point inside a wall                               | order flagged `approx`, units end ≤ 6 m from the point, done in ≤ 1.2× expected                                                         |
| S5  | gate closes / wall destroyed mid-path                    | affected units re-path within 10 ticks and still arrive (or end `blocked` with reason)                                                  |
| S6  | moving group passes through idle group (idle in the way) | idle units are pushed aside, none pushed into a wall, none end overlapping                                                              |
| S7  | Fight to point, 5 enemies near the route                 | engage and kill them, then continue and arrive; no unit idle on the route afterwards                                                    |
| S8  | 12 melee vs 1 target, open ground                        | all assigned a slot or retargeted within 2 s; ≥ 90 % have attacked within 4 s; no pile-up > 2 m from target                             |
| S9  | line drag, 20 mixed units, 20 m line                     | every unit ≤ 1 m from its slot at the end; melee in front rank; no crossing paths (> 90 % of units keep their left–right order)         |
| S10 | determinism                                              | scenario with 100 units, 2000 ticks, run twice and with a replay: equal state hash                                                      |
| S11 | order queue: Move A, Fight B, Move C (Shift)             | executed in order; `done` events in order; replacing without Shift clears the queue                                                     |
| S12 | Guard / Patrol / Hold / Stop                             | Guard follows within 4 m and defends; Patrol loops ≥ 3 times; Hold never moves and is never pushed; Stop clears the queue within 1 tick |
| S13 | explicit Attack on a target behind others                | units path around/through slots, focus the target, ignore others until it dies, then resume the queue                                   |
| S14 | 200 units all ordered across the map (perf)              | sim step p95 ≤ 4 ms, p99 ≤ 8 ms on CI; path budget never starves a unit longer than 1 s                                                 |

Budgets: the server tick must stay inside the Free-plan CPU limits (TECH_PLAN §9.5). If S14 fails, reduce field resolution/budget, not unit counts, and log it.

Playwright (software WebGL allowed to be slow): one e2e test per client item in §5 and one that issues Move, Fight and a line-drag formation order, checks the order marker, the order line, the panel text and that the selected units actually moved in the next snapshot. Flaky timing under software WebGL is logged, not fixed by sleeping.

---

## 11. Phases

Each phase = one chat. Prompt template at the end of §12.

### U1 – Movement core + tooling (Opus)

- U1-1 Build the scenario runner, `sim:scenario`, ASCII report and the invariants (§9 D2–D4). Run S1–S6 against the **current** code and record the baseline numbers in `docs/DECISIONS.md` (do not fix yet).
- U1-2 Goal-cell flow fields with cache, passability version, lazy build under a CPU budget (M1, M9).
- U1-3 Steering, collision, pushing, spreading, facing (M2–M5, M10, M11).
- U1-4 Stuck ladder, unreachable target, group speed (M6–M8).
- U1-5 Client debug overlay (D1), S1–S6, S10 green, perf check S14 (movement part).
  Done when: §2.2 holds and the baseline vs after table is in DECISIONS.

### U2 – Orders, queue, stances, protocol (Sonnet)

- U2-1 Order types and queue in sim (§3 table, O1, O4, O5).
- U2-2 Validation, ack, events, protocol bump (O2, O3, O8) with tests.
- U2-3 Rally points for production buildings (§7).
- U2-4 Hold position/Guard/Patrol/Stop details (S12).
- U2-5 Remove old order code paths; map old commands.
- U2-6 Bot switched to the new order API (O7); bot tests green with the v1.1 tech tree enabled.
  Done when: §3.1.

### U3 – Formations (Sonnet)

- U3-1 Server slot computation (F1–F3, F7), presets (F5).
- U3-2 Keep formation while moving and after fights (F4, F6).
- U3-3 Bot uses `line` for defence and `column` for gate pushes.
  Done when: §4.1 (S9).

### U4 – Combat behaviour (Opus)

- U4-1 Acquisition, priorities, no-flicker rule (C1, C2, C8).
- U4-2 Leash, engage state, return-to-order (C3).
- U4-3 Melee slots, ranged LoS handling (C4, C5).
- U4-4 Attack timing, projectiles, events (C6, C7, C10).
- U4-5 Run S7, S8, S13 + all invariants; then **re-run `sim:balance` (≤ 100 rounds), log the numbers, do not tune**.
  Done when: §6.1.

### U5 – Client input and feedback (Sonnet; UI looks per `docs/UI_STYLE.md`)

- U5-1 Selection (S1–S3, S6, S8).
- U5-2 Control groups, select idle/army, key map resolution (S4, S5, S7).
- U5-3 Order input: hotkeys, cursor, right-click, drag formation ghost (K3, K7).
- U5-4 Markers, order lines, selection rings, health bars, panel state text (K1, K2, K4, K8, K9).
- U5-5 Interpolation/smoothing, combat readability, performance budget (K5, K6, K10).
- U5-6 Playwright tests from §10.
  Done when: §5.1 plus K1–K10 each verified by a test or a documented manual check in `docs/PROGRESS.md`.

### U6 – Tuning and release check (Opus)

- U6-1 Run S1–S14 with 5 different seeds; fix any flake in the sim (not by loosening criteria).
- U6-2 Run `sim:balance` (≤ 100 rounds), compare to the C5 targets (ATT win rate 40–60 %, round length 8–13 min, camp raids < 15 % of rounds). Tune only values in `balance/movement.ts` and `balance/combat.ts`. One re-run, log both runs.
- U6-3 Run `?bench=1` on the CI scene and log frame times (no tuning without a real PC measurement; the user measures on the school PC).
- U6-4 Update `docs/RELEASE_CHECKLIST.md` with the unit-control checks and mark the debug overlay disabled in ranked.
  Done when: all scenarios green on 5 seeds, balance numbers logged, checklist updated.

---

## 12. Clarifications (no open questions)

- Unit counts, speeds, ranges, windups: taken from existing balance files; new fields (`radius`, `turnRate`, `mass`, `pushPriority`, `acquireRange`, `leash`, windup/backswing ticks) get defaults in the new balance files, all in one place.
- Naval/air/vehicle physics: out of scope. Climbing ladders / wall walking stays as in TECH_PLAN; those units use the same orders, with the wall-walk cells in the nav grid.
- Hero mode movement/combat is unchanged except that non-hero units obey §3.
- Do not add new unit types, new commands or new keys beyond this document.
- When in doubt between "simpler and deterministic" and "more BAR-like", choose simpler and deterministic and log it.

**Prompt template per chat (change only the phase id):**

```
Do phase U1 per docs/UNIT_CONTROL_v1_2.md (read only that document plus CLAUDE.md and docs/PROGRESS.md). Bot tests, sim:match and sim:balance run with the v1.1 tech tree and start buildings enabled. Token budget rules in CLAUDE.md apply. Work only on main: git checkout main && git pull first; before pushing, git pull --rebase origin main (retry if rejected); push to origin main at the end, only after pnpm check is green. No other branches.
```

Recommended models: U1 Opus, U2 Sonnet, U3 Sonnet, U4 Opus, U5 Sonnet, U6 Opus.

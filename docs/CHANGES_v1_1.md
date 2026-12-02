# SIEGE — Change Plan v1.1: Economy, Bases and Tech

> **Audience:** the AI agent (Claude Code) that builds SIEGE.
> **Relation to other docs:** this file changes `docs/TECH_PLAN.md` and `docs/SIEGE_game_design.md`. Where they conflict, **this file wins**. Everything not mentioned here stays as it is now in the code and in `docs/DECISIONS.md`. In particular, these recent decisions stay in force:
>
> - humans have no waves;
> - line-of-sight targeting;
> - the Knight hit cap.
>   **Rule:** do not change the intent of this file. If something is unspecified, choose the simplest consistent option, implement it, and log it in `docs/DECISIONS.md`. Do not stop to ask.
>   **Process:** same as before.
> - One phase (C1–C5) per chat session.
> - Work on `main` only. Use `git pull --rebase` before every push.
> - Follow the token budget rules in `CLAUDE.md`.
> - Write all numbers into `packages/shared/src/balance/`. They are defaults to tune later.
> - At the start of C1, copy this file to `docs/CHANGES_v1_1.md` and add every C-requirement ID to `docs/PROGRESS.md`.

---

## 1. Goal

Rounds become longer, mini-RTS matches.

- Both sides start with only basic units.
- During the round they build **economy buildings** (gold income) and **production buildings** (unlock unit types and siege equipment).
- The attacker gets a **strong economic boost** and builds its own **camp**. The defender may raid the camp, but the camp is well protected.
- The main gate is much tougher and cannot be repaired endlessly, so a siege takes real effort.

Only one resource: **gold**. Heroes have **no levels**.

---

## 2. Match structure (changes to TECH_PLAN §5.11, §6.1)

Scoring and the round structure stay as they are:

- 1 point per round
- the match is won with a 2-point lead
- maximum 5 rounds
- roles alternate

**Phase timings:**

| Phase        | New value                                                                                                             |
| ------------ | --------------------------------------------------------------------------------------------------------------------- |
| PREP         | 90 s. Buildings placed in PREP are built **instantly** (both sides)                                                   |
| BATTLE       | **600 s** (10 min)                                                                                                    |
| Breach bonus | the first destroyed outer wall segment or main gate adds **120 s**, once per round (this replaces the current +180 s) |
| OVERTIME     | unchanged (30 s, core < 25 %)                                                                                         |

The target round length is 10–12 minutes.

---

## 3. Economy (changes to §5.8, §6.2)

### 3.1 Starting values

| Key                    | ATT | DEF |
| ---------------------- | --- | --- |
| startBudget            | 600 | 900 |
| passiveIncome (gold/s) | 2   | 1   |

- All existing bounties stay: kills, destroyed structures, and the "every 8 attacker kills" bounty.
- **New ATT bounty:** destroying a DEF economy building pays **60 g**.
- **New DEF bounty:** destroying an ATT building pays **40 g**.

### 3.2 Economy buildings

Each economy building has a **count limit** and **diminishing returns**: the k-th building of the same type yields `income × 0.85^(k−1)`.

| Building    | Side | Cost | Build time | HP   | Footprint | Income | Limit | Where                   |
| ----------- | ---- | ---- | ---------- | ---- | --------- | ------ | ----- | ----------------------- |
| Supply Camp | ATT  | 120  | 10 s       | 900  | 4×4       | 6 g/s  | 6     | ATT base zone           |
| Lumber Camp | ATT  | 160  | 12 s       | 700  | 4×4       | 10 g/s | 4     | ATT forward zone (§5.2) |
| Treasury    | DEF  | 180  | 12 s       | 1200 | 4×4       | 5 g/s  | 4     | Z_COURTYARD             |
| Market      | DEF  | 140  | 10 s       | 700  | 4×4       | 7 g/s  | 3     | Z_FOREGATE              |

These numbers already contain the **attacker boost**: the attacker's buildings are cheaper, yield more and have higher limits. Target ratio at minute 5 of a typical round: ATT income is about 1.6× DEF income.

### 3.3 Purchase queue (applies to units, guards and siege machines)

- **Buying with enough gold:** the unit spawns **immediately** at its production building. Units have no production time.
- **Buying without enough gold:** the order goes into that building's **queue**. Each building can hold at most **10 queued units**.
- **Queue processing:**
  - Every tick, queues are processed in global FIFO order.
  - When the gold for the first queued item is available, it is paid and the unit spawns.
  - Gold is never "reserved"; spending on anything else simply delays the queue.
- **Cancelling:** a queued item can be cancelled at no cost. Nothing has been paid yet.
- **Destroyed building:** its queue is cleared.
- **UI:**
  - each production building shows its queue (icons with a count);
  - right-clicking an icon cancels one item;
  - the top bar shows "Queued: N".

### 3.4 Building construction

- **In PREP:** construction is instant.
- **In BATTLE/OVERTIME:**
  - A building appears as a **construction site** with 25 % HP. It grows linearly to 100 % over its build time and only works once finished.
  - Cost is paid when it is placed.
  - Damage to a construction site slows nothing, but at 0 HP it is destroyed with no refund.
- **OVERTIME:** the existing rule still applies (no new towers, walls or gates). Economy and production buildings also cannot be started in OVERTIME.
- **Selling:** in PREP, a building is refunded at 100 %. In BATTLE it can be sold for 50 %, except while it is under attack (damage taken in the last 5 s).

---

## 4. Tech tree (production buildings)

- **Starting units:** each side starts with only its **starting building** for free, already placed at round start. It unlocks the basic units.
- **Unlocking more:** further unit types need their building. If a building is destroyed, its units stop being purchasable until it is rebuilt. Units already on the field stay.
- **Units spawn** at the nearest finished building that unlocks them.

### 4.1 Attacker

| Building                                   | Cost | Time | HP   | Footprint        | Requires       | Unlocks                                        |
| ------------------------------------------ | ---- | ---- | ---- | ---------------- | -------------- | ---------------------------------------------- |
| **War Camp** (start, free, indestructible) | –    | –    | –    | 6×6 at (240,128) | –              | swordsman, archer                              |
| Armory                                     | 150  | 12 s | 1000 | 4×4              | –              | shieldbearer, ladder bearer                    |
| Archery Range                              | 160  | 12 s | 900  | 4×4              | –              | sniper                                         |
| Siege Workshop                             | 250  | 18 s | 1400 | 6×6              | Armory         | ram, catapult                                  |
| Great Workshop                             | 300  | 20 s | 1600 | 6×6              | Siege Workshop | siege tower                                    |
| Sappers' Lodge                             | 200  | 15 s | 900  | 4×4              | Armory         | sapper                                         |
| Shrine                                     | 250  | 15 s | 1000 | 4×4              | Archery Range  | the 3 fantasy abilities (loadout still 2 of 3) |

### 4.2 Defender

| Building                                | Cost | Time | HP   | Footprint | Requires | Unlocks                                                                   |
| --------------------------------------- | ---- | ---- | ---- | --------- | -------- | ------------------------------------------------------------------------- |
| **Guardhouse** (start, free, in Z_CORE) | –    | –    | 2000 | 4×4       | –        | footman, arrow tower, spikes, wood wall                                   |
| Barracks                                | 160  | 12 s | 1200 | 4×4       | –        | crossbowman, reinforcement gate                                           |
| Chapel                                  | 150  | 12 s | 900  | 4×4       | Barracks | priest                                                                    |
| Forge                                   | 200  | 15 s | 1400 | 4×4       | –        | stone wall, ballista, built gate, gate reinforcement upgrade, burning oil |
| Mage Tower (building)                   | 220  | 15 s | 1000 | 4×4       | Forge    | magic tower, ice rune                                                     |
| Listening Station                       | 120  | 10 s | 800  | 4×4       | –        | listening post, trapdoor                                                  |

- **Where:** DEF production buildings can be placed in Z_COURTYARD and Z_CORE.
- **Guardhouse:** it is destructible. If it is destroyed, footmen are bought at the core instead (same price +20 %).
- **Rule change:** structures and traps also need their unlocking building. This replaces the current "everything available from the start".

---

## 5. Attacker camp

### 5.1 Base zone

- **Zone:** the deploy zone grows into the **ATT base zone**: ground cells with x 204–252 and z 84–172, excluding route corridors (8 m around route polylines) and the hill.
- **Clearing:** trees in this zone are removed (visual).
- **Construction:** ATT buildings are placed in this zone with the same placement UI the defender uses (ghost preview, validity colors, rotation).

### 5.2 Forward zone

- **Zone:** forest cells with x 176–204 and z 60–196, plus the hill slopes below a height of 4 m.
- **Allowed buildings:** only Lumber Camps (and nothing else) can be built here. It is closer to the castle and less protected, which makes it the attacker's risk/reward choice.

### 5.3 Camp protection (the "big boost")

The defender **may** attack the camp, but it should rarely pay off:

- **Damage taken:** buildings in the **base zone** take **×0.4 damage** from DEF units and DEF heroes. Forward-zone buildings take normal damage.
- **Camp watch:** every finished ATT building in the base zone (and the War Camp) shoots at DEF units within **18 m**: 12 damage/1.2 s, priority hero > units.
- **Alarm:** when an ATT building is damaged, the attacker gets the announcement "Camp under attack" and a minimap ping (once per 10 s).
- **Distance and vision:** the camp is far from the castle (about 90 m). DEF units walking there are visible to the attacker in the open forest (existing fog rules).

---

## 6. Gate and walls (changes to §5.5, §6.4)

| Item                         | New rule                                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Main gate (`map_gate`) HP    | **8000** (was 3000)                                                                                                                              |
| Inner gate HP                | 5000                                                                                                                                             |
| Built gate HP                | 2500                                                                                                                                             |
| Repair blocked               | while the structure took damage in the last **10 s** (was 2 s pause)                                                                             |
| Repair cap                   | gates and walls can be repaired only up to **60 % of maxHp** during BATTLE/OVERTIME (100 % in PREP)                                              |
| Gate repair cost             | ×3 the normal repairCostPerHp (walls ×1.5)                                                                                                       |
| Destroyed main or inner gate | cannot be rebuilt during the round. The defender may place a **Barricade** in its gap: 1200 HP, 200 g, 8 s build time, 1 per gap, not repairable |
| Destroyed outer wall segment | rebuild stays possible, but costs 250 g and takes 12 s                                                                                           |

- **Core:** unchanged. Its repair keeps its current rules.

---

## 7. Bot changes

The bot must play the new economy at all difficulties.

|                       | Easy                                 | Medium                           | Hard                                                                 |
| --------------------- | ------------------------------------ | -------------------------------- | -------------------------------------------------------------------- |
| economy buildings     | builds 2, slowly                     | builds toward ~70 % of limits    | builds toward limits, defends them                                   |
| tech                  | fixed order, stops at Siege Workshop | fixed order incl. Great Workshop | adapts tech to revealed defense (e.g. Forge seen → more catapults)   |
| ATT raid response     | none                                 | sends nearby units back          | pulls the hero and units back, rebuilds                              |
| DEF raids on ATT camp | never                                | never                            | rarely: a hero raid on a forward Lumber Camp when ATT units are away |
| queue use             | buys only with gold available        | uses the queue                   | uses the queue and keeps gold for planned buildings                  |

- **Layouts:** bot build orders are data files (`bot/buildOrders.ts`), like the DEF layouts.
- **Waves:** bots still use waves internally.

---

## 8. UI changes

- **Attacker:** gets a **Build** tab in the command panel (economy and production buildings), next to the unit tabs. Unit buttons of locked types are greyed out with a lock icon. Their tooltip names the required building.
- **Both sides:** each production building, when selected, shows its unit buttons and its queue. The command panel tabs show unit buttons from all finished buildings.
- **Top bar:** income per second (the real current income), the number of queued items, and a small "tech" row with icons of finished buildings.
- **Minimap:** shows own buildings, and enemy buildings once seen (last-known state).
- **Style:** everything follows `docs/UI_STYLE.md`.

---

## 9. Phases (one chat each)

### C1 — Simulation: buildings, construction, economy, queue

| ID   | Requirement                                                                                                                                       | DoD                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| C1-1 | Copy this file to `docs/CHANGES_v1_1.md` and add every C-ID to `PROGRESS.md`                                                                      | files present                                                               |
| C1-2 | Balance config for §2, §3, §4, §6 (all tables)                                                                                                    | typed; config shape snapshot test updated                                   |
| C1-3 | ATT base zone + forward zone in map data; placement rules per §3.2, §4, §5                                                                        | tests: valid/invalid placement for every new building in each zone          |
| C1-4 | Construction sites (§3.4): instant in PREP, timed in BATTLE, 25 %→100 % HP, works only when finished, OVERTIME restriction, 50 % battle sell rule | tests for each rule                                                         |
| C1-5 | Economy buildings with diminishing returns and limits; new bounties; new start budgets and passive income                                         | tests: income with 1, 2, 3 Supply Camps matches the formula; limit enforced |
| C1-6 | Purchase queue (§3.3): instant buy with gold, FIFO queue otherwise, max 10 per building, cancel, cleared on destruction                           | tests for each rule                                                         |
| C1-7 | Phase timings and breach bonus (§2)                                                                                                               | tests: BATTLE 600 s; +120 s once on first breach                            |

### C2 — Simulation: tech tree, camp protection, gates

| ID   | Requirement                                                                                                                                                 | DoD                                                                                                                                       |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| C2-1 | Starting buildings (War Camp, Guardhouse) spawned each round; tech requirements for units, structures, traps (§4)                                           | tests: locked unit/structure purchase rejected with reason `locked`; unlock after building finishes; destroyed building relocks purchases |
| C2-2 | Unit spawning at the nearest finished unlocking building; Guardhouse-destroyed fallback                                                                     | tests                                                                                                                                     |
| C2-3 | Camp protection (§5.3): ×0.4 damage in base zone, camp watch fire, alarm event                                                                              | tests                                                                                                                                     |
| C2-4 | Gate and wall rules (§6): new HP, 10 s repair block, 60 % repair cap in battle, repair cost multipliers, no gate rebuild, barricade, wall rebuild cost/time | one test per rule                                                                                                                         |
| C2-5 | Protocol: new entity types, queue state and tech state in the player view and the binary snapshot; protocol version bump                                    | encode/decode roundtrip tests                                                                                                             |

### C3 — Bot

| ID   | Requirement                                                          | DoD                                                                                                                                                                    |
| ---- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C3-1 | Bot build orders and economy per §7 for all difficulties, both roles | test: every difficulty finishes a full round without invalid-command back-off loops                                                                                    |
| C3-2 | Raid response and Hard DEF raids (§7)                                | tests with scripted situations                                                                                                                                         |
| C3-3 | Sanity and baseline                                                  | Hard ATT beats Easy DEF ≥ 80 % (50 rounds) and Hard DEF beats Easy ATT ≥ 80 % (50 rounds); one `sim:balance` of at most 100 rounds recorded in PROGRESS.md (no tuning) |

### C4 — Client: UI and rendering

| ID   | Requirement                                                                                                                                                                                                              | DoD                                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| C4-1 | ATT Build tab, placement UI for ATT, zones highlighted during placement                                                                                                                                                  | e2e: ATT places a Supply Camp in PREP                                             |
| C4-2 | Production building selection with unit buttons and queue display, cancel by right-click, locked buttons with tooltips (§8)                                                                                              | e2e: buy a unit without gold → it appears in the queue → spawns when gold arrives |
| C4-3 | Top bar income, queued count, tech row; minimap buildings                                                                                                                                                                | fields update from snapshots                                                      |
| C4-4 | Construction site visuals (scaffolding look, progress bar), building models for all new buildings (CC0 pack pieces if available, otherwise generated per TECH_PLAN §14.3), camp watch arrows, alarm announcement + sound | every new building has a distinct model; gallery screenshot updated               |
| C4-5 | Tutorial updated: build a Supply Camp, an Armory, queue a unit                                                                                                                                                           | tutorial e2e passes                                                               |

### C5 — Balance and release check

| ID   | Requirement                                                                                                             | DoD                                                                                                                        |
| ---- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| C5-1 | `sim:balance` Hard vs Hard, max 200 rounds per run, max 3 tuning attempts, values in `balance/` only                    | target ATT win rate 40–60 %; average round length 8–13 min; ATT income at 5 min ≈ 1.5–1.8× DEF; results and changes logged |
| C5-2 | DEF raids on the ATT camp happen in < 15 % of Hard vs Hard rounds and succeed (destroy ≥ 1 base-zone building) in < 5 % | measured and logged                                                                                                        |
| C5-3 | Free-plan check: one full 5-round match still uses < 2 % of the daily request limit                                     | measured with `pnpm load:check`                                                                                            |
| C5-4 | Full `pnpm check` and `pnpm e2e`; update `docs/RELEASE_CHECKLIST.md` and README (new mechanics)                         | known load flakes only logged                                                                                              |

---

## 10. Out of scope for v1.1

- Second resource (wood/stone).
- Hero levels.
- Changing the round count or scoring.
- New maps.

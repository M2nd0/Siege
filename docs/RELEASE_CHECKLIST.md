# SIEGE release checklist (P16-4)

Every item maps a rule of `docs/SIEGE_game_design.md` §3–18 (with the TECH_PLAN §18 clarifications) to something that can be verified.
`[x]` = verified on 2026-12-02 by the named evidence (unit tests in `packages/*`, e2e in `e2e/`, `pnpm net:smoke`, `pnpm load:check`, `pnpm sim:balance`).
`[ ]` = needs a person at a real PC (visual, audio, feel) or the production setup; the reason is given.

## §3 Match structure

- [x] 3.1 Roles alternate A/B/A/B/A; first attacker random, room creator may choose — `match` flow tests, `net:smoke` "creator attacks first"
- [x] 3.2 1 point per round; match ends at a 2-point lead; max 5 rounds; tie-break core damage then P0 — `flow.test` (`isMatchOver`, `decideMatchWinner`)
- [x] 3.3 ATT wins by destroying the core, DEF when the core survives time + overtime — match tests, `sim:balance` round results
- [x] 3.4 / 4.4 Timings from `balance/global.ts` (rule change: BATTLE 6 min, +3 min once on first outer breach); overtime +30 s when core < 25 %, no new towers/walls in overtime — match/overtime tests, `battle_extended` test

## §4 Round flow

- [x] 4.1 Secret hero pick, revealed at battle start, changeable between rounds — fog/view tests, hero persistence test
- [x] 4.2 PREP: DEF builds in zones within budget; ATT buys units, siege and loadout; Ready ends PREP early when both are ready — build/economy tests, e2e `P7-3`
- [x] 4.3 BATTLE: ATT buys and orders units (rule change: no waves for humans), DEF repairs/buys guards/traps, hero any time — `humanOrders.test`, e2e local match

## §5 Views and controls

- [x] 5.1 Commander: zoom/pan/rotate, select click/box/Shift, control groups, LMB orders, build preview, top bar — `inputMapping.test`, e2e `P7-*`
- [x] 5.2 Hero: WASD, jump, sprint, dodge, LMB/RMB per class, Q/E/R, order wheel, same key (F) back after 1.5 s — `heroAbilities.test`, hero input tests
- [x] 5.3 3 s switch cooldown; AI hero weaker (×0.6, no R); army keeps last orders; dead hero forces commander mode — hero AI tests
- [ ] 5.4 Battle feel (stagger, ragdolls, wall debris) — client-only Rapier; check by eye on a real PC

## §6 Economy

- [x] 6.1 Start budgets DEF 1200 / ATT 800 — `economy.test`
- [x] 6.2 Passive income, kill bounties (hero larger), ATT structure bounties, DEF kill bounty (rule change, replaces wave repel) — `economy.test`
- [x] 6.3 Costs; repairs cost a fraction of the build price — `economy.test`, structure tests
- [x] 6.4 No gold carried over; opponent gold shown only in quarters — round reset test, view tests

## §7 Defender

- [x] 7.1 Building only in map zones — placement tests
- [x] 7.2 Towers (arrow, ballista, magic), traps (spikes, oil, ice rune, trapdoor), walls/gates with HP, guards (footman, crossbow, priest), reinforcement gate — structure/unit tests
- [x] 7.4 Repairs in battle, new traps/guards, guards movable, structures not — command validation tests

## §8 Attacker

- [x] 8.1 Infantry, siege (ram, catapult, siege tower), sapper/sniper, fantasy abilities (fire rain, freeze wall, troll) — unit/ability tests
- [x] 8.2 Three routes (gate, west wall with ladders, tunnel); human orders, ladder/tunnel order tasks — `humanOrders.test`, bot route tests
- [x] 8.3 Bot waves: cooldown, cancel/redirect with delay — wave tests (bot only after the rule change)

## §9 Heroes

- [x] 9.1–9.4 Four classes with LMB, RMB, Q/E/R as in TECH_PLAN §7.2 (values tuned in P16-1, see DECISIONS) — `heroAbilities.test`
- [x] 9.5 Respawn 10–20 s growing per death; ATT at the map edge, DEF at the core — respawn tests

## §10 Fog of war

- [x] Outer walls and towers always visible; traps/inner guards hidden until in range or revealed; DEF sees the incoming banner ~5 s ahead; narrower hero view; tunnels hidden until a listening post or hero reveals them; line of sight for AI targets (rule change) — fog/view tests, `filterEventsFor` tests

## §11 Map

- [x] Black Forest castle: ATT east edge, outer wall with gate and weak west wall, courtyard, keep with core, cellar tunnel exit, moat, forest, hill, build zones — map tests, nav tests
- [x] 11.2 Core does not regenerate, DEF may repair it for gold — core tests

## §12 Bot

- [x] Both roles, 3 difficulties, Hard uses routes/tunnel/ultimates/repairs, no hidden information — bot tests (`viewFor` only), sanity results in PROGRESS (P5-4)
- [x] Bot offered after 30 s of matchmaking, selectable from the menu; bot matches not rated but give stats and reduced XP — matchmaker tests, `record_match` tests

## §13 Online

- [x] 13.1 ELO-based matchmaking — matchmaker tests, `mm-smoke`
- [x] 13.2 Private room with code, first-attacker choice, unrated — `net:smoke`, e2e `private-room` (known load flake)
- [x] 13.3 30 s reconnect with autopilot, loss after 30 s; surrender round / match (from round 2) — `net:smoke`

## §14 Progression

- [x] 14.1 ELO, overall and seasonal leaderboard, leagues — `ranked` tests, DB integration
- [x] 14.2 Profile stats — DB integration (`record_match`)
- [x] 14.3 Cosmetic-only unlocks via XP — unlock tests, e2e unlocks
- [ ] End-to-end on production (register, ranked match, ELO change, leaderboard, equip) — P16-5, needs two real accounts and the service-role secret on the Worker

## §15 Balance

- [x] ATT win rate ~50 %: Hard vs Hard 53.0 % over 200 rounds (P16-1)
- [ ] No hero class always best: per-class targets 40–60 % not all met (DEF Thief, ATT Knight, DEF Mage) — known issue in PROGRESS, needs live data

## §16 Visual and audio style

- [x] Team colours relative to the viewer, highlighted core/gates/towers — client tests
- [ ] Music follows the round phase, hit/spell/voice sounds, warnings "wave incoming / wall falling / core below 25 %" — announcer events are tested; audio itself needs a listen on a real PC

## §17 Screens

- [x] Main menu, matchmaking timer with bot button after 30 s, hero pick, PREP, battle HUD, round end, match end (ELO, XP, unlocks, rematch), profile/leaderboard, settings with key rebinding — e2e smoke and screen tests

## §18 Tutorial

- [x] Tutorial vs easy bot, one attack and one defence part, reachable from the menu any time — `tutorial.test`, e2e `P15-3`

## §U Unit control (UNIT_CONTROL v1.2, U6)

- [x] Scenarios S1–S14 (incl. S2b, S7b, S7c, S9b) green on seeds 1–5 — `pnpm sim:scenario all --seed=N`, `scenarios.test.ts`; S14 wall-clock budget needs a quiet machine (see DECISIONS "U6")
- [x] Determinism (S10): same hash on rerun and replay — scenario S10, `determinism.test.ts`
- [x] Debug overlay (F3 / `?debug=units`) exists only for the local sim worker; ranked and online rooms have no debug feed, the component renders nothing — `UnitDebug.tsx`, `GameClient.debugSource()` returns null for network sources (DECISIONS U5 "D1")
- [x] Selection, control groups, RMB Move/Attack, line-drag formation, A/P/G + click, Shift queue, rally point — e2e `unit-control.spec.ts`, `orders.test`, `inputMapping.test`
- [x] Order markers, order lines, rings, bars, panel order text, smoothing — e2e `unit-control.spec.ts` (U5-4/6), K10 bench `?bench=1`
- [ ] Order feel at 150+ units (box select, line-drag ghost, order lines) on the school PC — software WebGL numbers only (K10 0.48 ms avg); measure on a real PC, no tuning before that
- [ ] Unit movement and fights by eye: no jitter at gates, melee wraps the target, ranged units stop at range, guards keep formation — needs a person at a real PC

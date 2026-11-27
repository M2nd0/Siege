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

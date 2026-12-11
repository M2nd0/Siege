# SIEGE – agent rules

- Read docs/PROJECT_MAP.md first: it shows what is where, so you do not have to read the whole code. Update it when you add, move or remove major files or mechanics.
- Read docs/TECH_PLAN.md, docs/PROGRESS.md, docs/DECISIONS.md at session start.
- Load the plugin skills listed for the current phase in TECH_PLAN §0.4 (Cloudflare, Supabase, Playwright, parallax-threejs, Meshy). If a plugin is missing, continue without it.
- One phase per chat session. Work on main. Commit per requirement: "P<n> <REQ-ID>: ...".
- Never change gameplay intent from docs/SIEGE_game_design.md. Clarifications are in TECH_PLAN §18.
- All tunable numbers live in packages/shared/src/balance. Never hard-code them.
- packages/sim must not import three, react, DOM, or Cloudflare APIs.
- The game must stay playable with placeholder assets.
- If a 3D model is missing: CC0 pack, then Meshy (TECH_PLAN §14.4; ask the user once to approve the credit cost), then generate it yourself in code (§14.3). Never wait for the user to supply assets.
- Before ending: pnpm check must pass; update docs/PROGRESS.md; if you added, moved, renamed or removed a major file, folder, command or mechanic, update docs/PROJECT_MAP.md in the same commit.
- If something is unspecified, choose the simplest consistent option, implement it, log it in docs/DECISIONS.md. Do not stop to ask (sole exception: approving Meshy credit spending, §14.4).
- Token budget: Tuning/optimization targets (balance %, performance numbers, "make it better"): max 3 attempts, then log as a known issue in PROGRESS.md and move on. Bugs and failing tests/DoD must be fixed; if 3 attempts fail, stop, re-read the relevant code and the plan, and pick a different approach instead of repeating variations.
- Run only the relevant tests while working and the full `pnpm check` once at the end.
- Never run `sim:balance` with more than 50 rounds unless a DoD requires it.
- Don't write throwaway scripts to investigate; read the code instead.
- Every UI element (colours, fonts, spacing, panels, buttons, icons, HUD) follows docs/UI_STYLE.md. Use its tokens, prefix CSS classes by screen, never add global generic class names.

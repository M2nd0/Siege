# SIEGE

Realtime 1v1 castle-siege game for desktop browsers (attacker vs defender, rounds with role swap).

- Gameplay design: [`docs/SIEGE_game_design.md`](docs/SIEGE_game_design.md) (Czech)
- Technical plan: [`docs/TECH_PLAN.md`](docs/TECH_PLAN.md)
- Progress: [`docs/PROGRESS.md`](docs/PROGRESS.md) · Decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md)

## Requirements

Node 20+ and pnpm 10 (`corepack enable`).

## Scripts

| Command           | What it does                                                                           |
| ----------------- | -------------------------------------------------------------------------------------- |
| `pnpm install`    | install all workspaces                                                                 |
| `pnpm dev`        | client (Vite, :5173) + Worker (`wrangler dev`, :8787)                                  |
| `pnpm dev:client` | client only                                                                            |
| `pnpm check`      | typecheck + lint + test + build                                                        |
| `pnpm e2e`        | Playwright smoke tests (`pnpm exec playwright install chromium` once on a new machine) |
| `pnpm deploy`     | build and `wrangler deploy`                                                            |

## Layout

`packages/shared` (types, math, rng, balance, protocol) · `packages/sim` (authoritative
simulation, pure TS) · `apps/client` (Vite + Three.js + React) · `apps/server` (Cloudflare
Worker + Durable Objects) · `e2e` (Playwright) · `tools` (headless runners).

<!-- redeploy trigger: no functional change -->

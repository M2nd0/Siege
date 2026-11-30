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
| `pnpm net:smoke`  | online integration test against `--base=<url>` (default: `wrangler dev` on :8787)      |

## Layout

`packages/shared` (types, math, rng, balance, protocol) · `packages/sim` (authoritative
simulation, pure TS) · `apps/client` (Vite + Three.js + React) · `apps/server` (Cloudflare
Worker + Durable Objects) · `e2e` (Playwright) · `tools` (headless runners).

## Deployment (Cloudflare Workers)

The Cloudflare project **siege** is connected to GitHub and deploys every push to `main`
(root directory `apps/server`, build command `cd ../.. && pnpm run build`). Live URL:
<https://siege.mendo-univesal.workers.dev> (`/api/health` → `{ok:true,build}`).
Manual deploy: `pnpm deploy` (needs `wrangler login` or `CLOUDFLARE_API_TOKEN`).

The Worker runs on the **Workers Free plan**: no `[limits]` section in `wrangler.toml`; the
Durable Objects are SQLite-backed (`new_sqlite_classes`).

### Required secrets and variables

| Name                                           | Needed from | Purpose                                            |
| ---------------------------------------------- | ----------- | -------------------------------------------------- |
| _none_                                         | P9          | guests, private rooms and bot matches need nothing |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`            | P10         | verify access tokens, persist results              |
| `SUPABASE_SERVICE_KEY` (`wrangler secret put`) | P10         | server-side result writes                          |

### Checking a deployment

```bash
curl https://siege.mendo-univesal.workers.dev/api/health
pnpm net:smoke --base=https://siege.mendo-univesal.workers.dev --quick
```

<!-- redeploy trigger: no functional change -->

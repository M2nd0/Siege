# SIEGE

Realtime 1v1 castle-siege game for desktop browsers (attacker vs defender, rounds with role swap).

- Gameplay design: [`docs/SIEGE_game_design.md`](docs/SIEGE_game_design.md) (Czech)
- Project map (what is where): [`docs/PROJECT_MAP.md`](docs/PROJECT_MAP.md)
- Technical plan: [`docs/TECH_PLAN.md`](docs/TECH_PLAN.md)
- Progress: [`docs/PROGRESS.md`](docs/PROGRESS.md) · Decisions: [`docs/DECISIONS.md`](docs/DECISIONS.md)

## Requirements

Node 20+ and pnpm 10 (`corepack enable`).

## Scripts

| Command            | What it does                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `pnpm install`     | install all workspaces                                                                       |
| `pnpm dev`         | client (Vite, :5173) + Worker (`wrangler dev`, :8787)                                        |
| `pnpm dev:client`  | client only                                                                                  |
| `pnpm check`       | typecheck + lint + test + build                                                              |
| `pnpm e2e`         | Playwright smoke tests (`pnpm exec playwright install chromium` once on a new machine)       |
| `pnpm deploy`      | build and `wrangler deploy`                                                                  |
| `pnpm net:smoke`   | online integration test against `--base=<url>` (default: `wrangler dev` on :8787)            |
| `pnpm load:check`  | N concurrent bot matches to MATCH_END (`--base=<url> --matches=3`): tick time, request cost  |
| `pnpm sim:balance` | headless Hard vs Hard batch (`--rounds=200 --difficulty=hard`) → `reports/balance-<date>.md` |

## Tuning

All gameplay numbers live in `packages/shared/src/balance/` (heroes, units, structures, economy,
global timings, bot). Change a value, then run `pnpm sim:balance --rounds=200 --difficulty=hard`
and compare the report with the targets (ATT win rate 40–60 %, every hero class 40–60 % in both
roles). Run `pnpm test` afterwards: `balance.test.ts` snapshots the config shape (`-u` after adding
a key) and the hero tests read their numbers from the config. Record each change in
`docs/DECISIONS.md`.

The project `siege` on Cloudflare auto-deploys from `main` (root `apps/server`); `pnpm deploy` is
only needed for a manual deploy.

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

| Name                        | Kind                    | Purpose                                                             |
| --------------------------- | ----------------------- | ------------------------------------------------------------------- |
| `SUPABASE_URL`              | var (`wrangler.toml`)   | project URL, already set                                            |
| `SUPABASE_PUBLISHABLE_KEY`  | var (`wrangler.toml`)   | publishable key (public), used to verify user JWTs, already set     |
| `SUPABASE_SERVICE_ROLE_KEY` | **secret** (set by you) | the `sb_secret_…` key: result persistence and ratings (server only) |

**Set the Worker secret (once).** The Worker is named `siege`. Either in the dashboard
(Workers & Pages → siege → Settings → Variables and Secrets → Add → type _Secret_, name
`SUPABASE_SERVICE_ROLE_KEY`, value = the `sb_secret_…` key → Deploy), or from a terminal:

```bash
cd apps/server
pnpm exec wrangler secret put SUPABASE_SERVICE_ROLE_KEY
```

Without it guests, rooms and bot matches still work; ranked results are not saved and the
matchmaker cannot read ratings. Never put the secret key into the client or into git.
For `wrangler dev`, put `SUPABASE_SERVICE_ROLE_KEY=sb_secret_…` in `apps/server/.dev.vars`
(git-ignored).

## Supabase (accounts, ratings, stats)

Project **siege** (ref `figzgsknjaygzcpaudzd`, <https://figzgsknjaygzcpaudzd.supabase.co>).
Migrations live in `supabase/migrations/` (`0001_init.sql` schema, RLS, views, trigger,
`record_match`; `0002_seed.sql` seasons, default cosmetics, challenge pool; `0003_progression.sql`
XP/levels, level rewards, daily challenges, tutorial reward, `record_match` v2;
`0004_catalog_seed.sql` the full cosmetics catalog, generated from
`packages/shared/src/catalog.ts` with `pnpm catalog:seed`).

- `pnpm db:push` applies the pending files through the Management API
  (needs `SUPABASE_ACCESS_TOKEN`; skips versions already applied). `pnpm db:test` runs the RLS and
  `record_match` integration test against the project (needs `SUPABASE_SERVICE_ROLE_KEY`);
  `pnpm mm:smoke` tests matchmaking and ranked persistence against a running server.
- **Without a token** open Supabase → SQL Editor → New query, paste the whole of
  `supabase/migrations/0001_init.sql`, Run; then the same for `0002_seed.sql`, `0003_progression.sql`
  and `0004_catalog_seed.sql`, in this order.
- **Google login:** the code path exists (`Continue with Google`). To enable it: Google Cloud
  Console → APIs & Services → Credentials → OAuth client (Web) with the authorised redirect URI
  `https://figzgsknjaygzcpaudzd.supabase.co/auth/v1/callback`; then Supabase → Authentication →
  Sign In / Providers → Google → paste client id and secret → Save. Also set Authentication → URL
  Configuration: Site URL `https://siege.mendo-univesal.workers.dev` and add
  `http://localhost:5173` to the redirect URLs.
- **E-mail sign-up** works out of the box; Supabase's built-in mailer is rate limited. For quick
  testing switch off Authentication → Sign In / Providers → Email → "Confirm email".

### Checking a deployment

```bash
curl https://siege.mendo-univesal.workers.dev/api/health
pnpm net:smoke --base=https://siege.mendo-univesal.workers.dev --quick
```

<!-- redeploy trigger: no functional change -->

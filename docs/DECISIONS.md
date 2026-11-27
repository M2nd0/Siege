# SIEGE — Decisions

Decisions taken during implementation where the design doc and TECH_PLAN were silent or
needed interpretation. Newest last. Format: `[phase/REQ] decision — reason`.

- [P0-1] ESLint uses the flat config `eslint.config.js` instead of `.eslintrc.cjs` (TECH_PLAN §3). — ESLint 9 deprecates eslintrc; flat config is the supported format. Same intent (ESLint + Prettier).
- [P0-1] Three.js pinned to the latest release (r187) rather than r17x. — TECH_PLAN §1 says "latest"; r17x was latest when the plan was written.
- [P0-1] Vite 7, Vitest 4, TypeScript 5.9, React 18, ESLint 9. — Current stable lines matching the plan (TS 5.x, React 18).
- [P0-1] Workspace packages `@siege/shared` and `@siege/sim` are consumed as TypeScript source (`exports` → `src/index.ts`); Vite, Wrangler (esbuild) and Vitest compile them. `tsc -b` uses project references with declaration-only output into `.tsbuild/`. — No separate package build step needed.
- [P0-1] The sim/shared "no three/react/DOM/Cloudflare" rule is enforced twice: tsconfig `lib: ["ES2022"]`, `types: []` (no DOM types), and ESLint `no-restricted-imports` / `no-restricted-globals`; `Math.random` is banned there by lint (determinism, TECH_PLAN §4).
- [P0-2] `pnpm build` builds the client first, then bundles the Worker with `wrangler deploy --dry-run --outdir dist` (the Worker serves `apps/client/dist` as static assets). `pnpm deploy` runs a real `wrangler deploy` after the build. `sim:match`, `sim:balance`, `db:push` are stubs until P5/P10.
- [P0-5] Desktop gate: the message shows when `innerWidth < 1280` or the device has a coarse pointer and no fine pointer; it re-evaluates on resize. — TECH_PLAN §1 ("touch devices or screens narrower than 1280 px").
- [P0-6] `wrangler.toml` routes `/api/*` and `/ws/*` to the Worker first (`run_worker_first`), everything else goes to static assets with SPA fallback. Health returns `{ok:true, build}` where `build` comes from the `BUILD` var (TECH_PLAN §9.1). `apps/server/scripts/ensure-assets-dir.mjs` creates a placeholder `apps/client/dist` so `wrangler dev` starts before the client has been built.
- [P0-6] `nodejs_compat` compatibility flag enabled. — Needed later for `supabase-js` and `msgpackr` inside the Worker.
- [P0-7] Vitest runs as one root config with `projects` for `shared` and `sim`. Playwright uses `@playwright/test` 1.63.0 (matches the browser pre-installed in the dev container) and starts the client dev server via `webServer`. The smoke test also covers the desktop gate.

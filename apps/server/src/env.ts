export interface Env {
  ASSETS: Fetcher;
  MATCH: DurableObjectNamespace;
  MATCHMAKER: DurableObjectNamespace;
  BUILD: string;
  /** Public project URL and publishable key (wrangler.toml [vars]). */
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  /** Secret `sb_secret_…` key (`wrangler secret put SUPABASE_SERVICE_ROLE_KEY`). Server only. */
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

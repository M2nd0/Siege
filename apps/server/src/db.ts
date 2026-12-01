import type { Env } from './env';

/** Server-side Supabase access with the secret key (never sent to a client). */
async function rest(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  return fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      'content-type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    },
  });
}

export interface PlayerRating {
  nickname: string;
  elo: number;
}

export async function fetchRating(env: Env, userId: string): Promise<PlayerRating | null> {
  const res = await rest(env, `profiles?id=eq.${encodeURIComponent(userId)}&select=nickname,elo`);
  if (!res.ok) return null;
  const rows = (await res.json()) as PlayerRating[];
  return rows[0] ?? null;
}

export interface RecordMatchPayload {
  matchId: string;
  mode: 'ranked' | 'private' | 'bot' | 'tutorial';
  botDifficulty?: string;
  p0: string | null;
  p1: string | null;
  winner: 0 | 1;
  score: [number, number];
  heroPicks: [string | null, string | null];
  rounds: unknown[];
  startedAt: string;
  endedAt: string;
}

export interface RecordedPlayer {
  idx: number;
  userId: string | null;
  eloBefore: number;
  eloAfter: number;
  eloDelta: number;
  xp: number;
}

/** Atomic write of one finished match (`record_match`, §10.3). Throws on failure. */
export async function recordMatch(
  env: Env,
  payload: RecordMatchPayload,
): Promise<RecordedPlayer[]> {
  const res = await rest(env, 'rpc/record_match', {
    method: 'POST',
    body: JSON.stringify({ payload }),
  });
  if (!res.ok) throw new Error(`record_match HTTP ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { players: RecordedPlayer[] }).players;
}

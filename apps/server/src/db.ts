import { COSMETIC_SLOTS, type EquippedSet } from '@siege/shared/catalog';
import type { MatchProgress } from '@siege/shared';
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
  if (!res.ok) throw new Error(`profiles HTTP ${res.status}: ${await res.text()}`);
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
  /** XP gained in the match (base + challenges). */
  xp: number;
  baseXp?: number;
  challengeXp?: number;
  level?: number;
  levelBefore?: number;
  xpTotal?: number;
  unlocks?: string[];
  challenges?: MatchProgress['challenges'];
}

/** The part of a `RecordedPlayer` the clients show after a match. */
export function progressOf(p: RecordedPlayer | undefined): MatchProgress | undefined {
  if (!p || p.userId === null || p.level === undefined) return undefined;
  return {
    level: p.level,
    levelBefore: p.levelBefore ?? p.level,
    xpTotal: p.xpTotal ?? 0,
    baseXp: p.baseXp ?? p.xp,
    challengeXp: p.challengeXp ?? 0,
    challenges: p.challenges ?? [],
  };
}

/** Equipped cosmetics of a user as `{slot: cosmeticId}` (service role; null on failure). */
export async function fetchEquipped(env: Env, userId: string): Promise<EquippedSet | null> {
  try {
    const res = await rest(
      env,
      `equipped?user_id=eq.${encodeURIComponent(userId)}&select=slot,cosmetic_id`,
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as { slot: string; cosmetic_id: string }[];
    const out: EquippedSet = {};
    for (const r of rows) {
      if ((COSMETIC_SLOTS as readonly string[]).includes(r.slot)) {
        out[r.slot as (typeof COSMETIC_SLOTS)[number]] = r.cosmetic_id;
      }
    }
    return out;
  } catch {
    return null;
  }
}

export interface TutorialResult {
  granted: boolean;
  xpGained?: number;
  xp?: number;
  level?: number;
  unlocks?: string[];
}

/** One-time tutorial reward (`complete_tutorial`, §10.3). */
export async function completeTutorial(env: Env, userId: string): Promise<TutorialResult> {
  const res = await rest(env, 'rpc/complete_tutorial', {
    method: 'POST',
    body: JSON.stringify({ uid: userId }),
  });
  if (!res.ok) throw new Error(`complete_tutorial HTTP ${res.status}: ${await res.text()}`);
  return (await res.json()) as TutorialResult;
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

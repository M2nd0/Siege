/** Supabase client, session store and account helpers (TECH_PLAN §10, P10-2). */
import { createClient, type Session } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';
import { nicknameError } from '@siege/shared';
import { guestId } from '../net/api';

// Public values (the publishable key is meant for browsers; RLS protects the data).
const URL = import.meta.env.VITE_SUPABASE_URL ?? 'https://figzgsknjaygzcpaudzd.supabase.co';
const KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_6qyb_LwO7tRFI-AYrZiMYw_6Of7cllM';

export const supabase = createClient(URL, KEY);

export interface Profile {
  id: string;
  nickname: string;
  elo: number;
  season_elo: number;
  ranked_games: number;
  xp: number;
  level: number;
}

interface AuthState {
  ready: boolean;
  session: Session | null;
  profile: Profile | null;
}

let state: AuthState = { ready: false, session: null, profile: null };
const listeners = new Set<() => void>();
const set = (s: Partial<AuthState>): void => {
  state = { ...state, ...s };
  listeners.forEach((l) => l());
};

export async function refreshProfile(): Promise<void> {
  const uid = state.session?.user.id;
  if (!uid) return set({ profile: null });
  const { data } = await supabase
    .from('profiles')
    .select('id,nickname,elo,season_elo,ranked_games,xp,level')
    .eq('id', uid)
    .maybeSingle();
  set({ profile: (data as Profile | null) ?? null });
}

supabase.auth.onAuthStateChange((_e, session) => {
  set({ session, ready: true });
  // Not inside the callback itself: supabase-js holds a lock while it runs.
  setTimeout(() => void refreshProfile(), 0);
});
void supabase.auth.getSession().then(({ data }) => {
  if (!state.ready) set({ session: data.session, ready: true });
});

export const useAuth = (): AuthState =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );

/** WebSocket token: the access JWT when logged in, else the guest token (§9.1). */
export async function authToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? `guest:${guestId()}`;
}

/** Network failures show as "Failed to fetch" (or a retryable auth error): say what it means. */
export function authErrorText(error: { message: string; status?: number; name?: string }): string {
  const unreachable =
    error.name === 'AuthRetryableFetchError' ||
    !error.status ||
    error.status >= 500 ||
    /failed to fetch/i.test(error.message);
  return unreachable
    ? 'Cannot reach the login server right now. Try again in a minute; if it keeps failing, play as guest.'
    : error.message;
}

export async function signUp(email: string, password: string): Promise<string | null> {
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return authErrorText(error);
  return data.session ? null : 'Check your e-mail to confirm the address, then log in.';
}

export async function signIn(email: string, password: string): Promise<string | null> {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  return error ? authErrorText(error) : null;
}

/** Google OAuth (the provider is enabled in the Supabase dashboard, see README). */
export async function signInGoogle(): Promise<string | null> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin },
  });
  return error ? error.message : null;
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
}

/** Validates client-side (same rules as the DB constraint), then updates; null = saved. */
export async function saveNickname(nick: string): Promise<string | null> {
  const bad = nicknameError(nick);
  if (bad) return bad;
  const uid = state.session?.user.id;
  if (!uid) return 'Not logged in';
  const { error } = await supabase.from('profiles').update({ nickname: nick }).eq('id', uid);
  if (error) return error.code === '23505' ? 'That nickname is already taken' : error.message;
  await refreshProfile();
  return null;
}

/** Fresh accounts (and Google sign-ups) still have the generated `player_123456` name. */
export const needsNickname = (p: Profile | null): boolean =>
  !!p && /^player_\d{6}$/.test(p.nickname);

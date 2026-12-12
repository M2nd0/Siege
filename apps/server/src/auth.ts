import { parseGuestToken } from '@siege/shared';
import type { Env } from './env';

/** Who is connecting: a logged-in user (verified JWT) or a guest. */
export interface Identity {
  /** Slot key: the user id or the guest id. */
  key: string;
  /** Supabase user id; null for guests. */
  userId: string | null;
}

/**
 * `token` is `guest:<uuid>` or a Supabase access JWT (§9.1). A JWT is verified by asking Supabase
 * Auth (`GET /auth/v1/user`), the same call as `supabase-js` `auth.getUser(token)`. Called once per
 * connection. null = invalid.
 */
export async function authenticate(token: string | null, env: Env): Promise<Identity | null> {
  if (!token) return null;
  const guest = parseGuestToken(token);
  if (guest) return { key: guest, userId: null };
  if (token.startsWith('guest:') || token.length > 4096 || token.split('.').length !== 3)
    return null;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: { authorization: `Bearer ${token}`, apikey: env.SUPABASE_PUBLISHABLE_KEY },
    });
    if (!res.ok) return null;
    const user = (await res.json()) as { id?: unknown };
    return typeof user.id === 'string' ? { key: user.id, userId: user.id } : null;
  } catch {
    return null;
  }
}

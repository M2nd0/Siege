/** HTTP API client and guest identity (TECH_PLAN §9.1). */
import type {
  BotLevel,
  BotMatchResponse,
  CreateRoomResponse,
  FirstAttackerChoice,
  RematchResponse,
  RoomStatus,
} from '@siege/shared';

const KEY = 'siege.guestId';

/** Stable random guest id; the reconnect token that identifies the slot. */
export function guestId(): string {
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'content-type': 'application/json' },
  });
  if (!res.ok) throw new Error(res.status === 404 ? 'NOT_FOUND' : `HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const createRoom = (firstAttacker: FirstAttackerChoice): Promise<CreateRoomResponse> =>
  call('/api/room', { method: 'POST', body: JSON.stringify({ firstAttacker }) });

export const getRoom = (code: string): Promise<RoomStatus> =>
  call(`/api/room/${encodeURIComponent(code)}`);

export const createBotMatch = (difficulty: BotLevel): Promise<BotMatchResponse> =>
  call('/api/bot-match', { method: 'POST', body: JSON.stringify({ difficulty }) });

export const rematchRoom = (from: string): Promise<RematchResponse> =>
  call('/api/rematch', { method: 'POST', body: JSON.stringify({ from }) });

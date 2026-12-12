/** HTTP API client and guest identity (TECH_PLAN §9.1). */
import type {
  BotLevel,
  BotMatchResponse,
  CreateRoomResponse,
  FirstAttackerChoice,
  LikeMapResponse,
  MapListResponse,
  MapRecord,
  MapRef,
  MapSort,
  PublishMapResponse,
  RematchResponse,
  RoomStatus,
} from '@siege/shared';
import { authToken } from '../auth/supabase';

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

export const createRoom = (
  firstAttacker: FirstAttackerChoice,
  mapRef?: MapRef,
): Promise<CreateRoomResponse> =>
  call('/api/room', { method: 'POST', body: JSON.stringify({ firstAttacker, mapRef }) });

export const getRoom = (code: string): Promise<RoomStatus> =>
  call(`/api/room/${encodeURIComponent(code)}`);

export const createBotMatch = (difficulty: BotLevel, mapRef?: MapRef): Promise<BotMatchResponse> =>
  call('/api/bot-match', { method: 'POST', body: JSON.stringify({ difficulty, mapRef }) });

/** Workshop calls (docs/MAP_EDITOR_PLAN.md D6). Writes send the login token. */
async function authed<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await authToken();
  const res = await fetch(path, {
    ...init,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

export const listMaps = (sort: MapSort, q: string): Promise<MapListResponse> =>
  call(`/api/maps?sort=${sort}&q=${encodeURIComponent(q)}`);

export const getMap = (id: string): Promise<MapRecord> =>
  call(`/api/maps/${encodeURIComponent(id)}`);

export const publishMap = (document: unknown): Promise<PublishMapResponse> =>
  authed('/api/maps', { method: 'POST', body: JSON.stringify({ document }) });

export const updateMap = (id: string, document: unknown): Promise<PublishMapResponse> =>
  authed(`/api/maps/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify({ document }),
  });

export const deleteMap = (id: string): Promise<{ ok: true }> =>
  authed(`/api/maps/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const likeMap = (id: string): Promise<LikeMapResponse> =>
  authed(`/api/maps/${encodeURIComponent(id)}/like`, { method: 'POST' });

export const rematchRoom = (from: string): Promise<RematchResponse> =>
  call('/api/rematch', { method: 'POST', body: JSON.stringify({ from }) });

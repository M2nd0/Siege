import type { MapRef } from '../maps/workshop';
/** HTTP API shapes and private-room codes (TECH_PLAN §9.1, §9.3). */
import { NET } from '../balance/client';
import type { BotLevel } from '../balance/bot';

export type FirstAttackerChoice = 'creator' | 'joiner' | 'random';

export interface CreateRoomRequest {
  firstAttacker: FirstAttackerChoice;
  /** Map to play; default official Black Forest (docs/MAP_EDITOR_PLAN.md D7). */
  mapRef?: MapRef;
}
export interface CreateRoomResponse {
  code: string;
}
export type RoomState = 'WAITING' | 'PLAYING' | 'ENDED';
export interface RoomStatus {
  code: string;
  state: RoomState;
  /** Connected humans (0..2). */
  players: number;
  /** Player index of the first attacker; undefined = random (used by rematch, §11.1). */
  firstAttacker?: 0 | 1;
  /** Server tick time since the match started (P16-2 load check). */
  tick?: { n: number; avgMs: number; maxMs: number };
}

/** `POST /api/rematch`: both players of a finished private match get the same new room. */
export interface RematchRequest {
  from: string;
}
export interface RematchResponse {
  code: string;
}

/** Deterministic rematch room code derived from hash bytes of the old match name. */
export function rematchCode(bytes: ArrayLike<number>): string {
  let i = 0;
  return makeRoomCode((n) => (bytes[i++ % bytes.length] ?? 0) % n);
}

export interface BotMatchRequest {
  difficulty: BotLevel;
  tutorial?: boolean;
  /** Map to play; default official Black Forest. Workshop maps are unranked (bot and room only). */
  mapRef?: MapRef;
}
export interface BotMatchResponse {
  matchId: string;
}

/** `random` is any function returning an integer in [0, n). */
export function makeRoomCode(random: (n: number) => number): string {
  let s = '';
  for (let i = 0; i < NET.roomCodeLength; i++)
    s += NET.roomCodeChars[random(NET.roomCodeChars.length)];
  return s;
}

/** Upper-cases and validates user input; null = not a valid code. */
export function normalizeRoomCode(input: string): string | null {
  const c = input.trim().toUpperCase();
  if (c.length !== NET.roomCodeLength) return null;
  for (const ch of c) if (!NET.roomCodeChars.includes(ch)) return null;
  return c;
}

/** Guest identity: `guest:<uuid>` (TECH_PLAN §9.1). Returns the id or null. */
export function parseGuestToken(token: string | null): string | null {
  if (!token || !token.startsWith('guest:')) return null;
  const id = token.slice(6);
  return /^[0-9a-zA-Z-]{8,64}$/.test(id) ? id : null;
}

/**
 * Message envelope (TECH_PLAN §8.1–8.3): every message is a msgpackr-encoded array
 * `[type, payload]`. Shared by the server (P9), the network source and the local sim source.
 */
import { Packr } from 'msgpackr';
import type { Command, WaveTemplate } from '../commands';
import type { PlayerIdx, CommandResult } from '../types';
import type { EquippedSet } from '../catalog';
import type { HeroInput } from './view';

export const MsgType = {
  // client → server
  hello: 1,
  cmd: 2,
  heroInput: 3,
  ping: 4,
  ack: 5,
  // server → client
  welcome: 10,
  snapshot: 11,
  events: 12,
  cmdResult: 13,
  pong: 14,
  matchEnd: 15,
  error: 16,
  /** Saved wave templates, sent on welcome / reconnect and after every successful save. */
  templates: 17,
  /** Matchmaking (`/ws/mm`): queue status, match found, bot offer after 30 s (§9.4). */
  queued: 18,
  matchFound: 19,
  offerBot: 20,
  /** Equipped cosmetics of both players, `[player0, player1]` (null = guest / unknown). */
  cosmetics: 21,
  /** Opponent presence: `connected:false` starts the reconnect grace period (§5.12, §11.1). */
  opponent: 22,
} as const;
export type MsgType = (typeof MsgType)[keyof typeof MsgType];

export interface WelcomeMsg {
  playerIdx: PlayerIdx;
  matchConfig: {
    seed: number;
    firstAttacker?: PlayerIdx;
    bot?: string | null;
    /** Equipped cosmetics known at welcome time (the opponent's may arrive later as `cosmetics`). */
    equipped?: EquippedPair;
  };
  mapId: string;
  protocolVersion: number;
  serverTime: number;
}

/** Equipped cosmetics of player 0 and player 1 (null = guest). */
export type EquippedPair = [EquippedSet | null, EquippedSet | null];

/** Account progress after a match (logged-in players only; TECH_PLAN §10.3–10.4). */
export interface MatchProgress {
  level: number;
  levelBefore: number;
  /** Total XP of the account after the match. */
  xpTotal: number;
  baseXp: number;
  challengeXp: number;
  challenges: {
    id: string;
    description: string;
    progress: number;
    target: number;
    completed: boolean;
    xp: number;
  }[];
}

export interface MatchEndMsg {
  winner: PlayerIdx | null;
  reason: string;
  score: [number, number];
  /** Per-round stats as produced by the simulation (`RoundResult[]`). */
  rounds: unknown[];
  eloDelta?: number;
  /** Rating before and after (ranked only). */
  elo?: [number, number];
  xpGained: number;
  /** New cosmetic ids granted by this match (level rewards, league emblem). */
  unlocks: string[];
  progress?: MatchProgress;
}

/**
 * Hero mode sends the input frames and the snapshot ack as one message (every 50 ms). With no
 * frames (commander mode) the same message is sent as `ack` every 200 ms.
 */
export interface HeroInputMsg {
  inputs: HeroInput[];
  /** Newest snapshot tick the client has applied. */
  ack: number;
}

/** Error codes of the `error` message. */
export type ErrorCode =
  'VERSION' | 'AUTH' | 'FULL' | 'NOT_FOUND' | 'EXPIRED' | 'BAD_REQUEST' | 'RATE';

export type ClientMsg =
  | [typeof MsgType.hello, { protocolVersion: number; clientBuild: string }]
  | [typeof MsgType.cmd, { cid: number; command: Command }]
  | [typeof MsgType.heroInput, HeroInputMsg]
  | [typeof MsgType.ping, { t: number }]
  | [typeof MsgType.ack, { tick: number }];

/** `E` is the event type (`SimEvent` from the simulation package). */
export type ServerMsg<E = unknown> =
  | [typeof MsgType.welcome, WelcomeMsg]
  | [typeof MsgType.snapshot, Uint8Array]
  | [typeof MsgType.events, E[]]
  | [typeof MsgType.cmdResult, { cid: number } & CommandResult]
  | [typeof MsgType.pong, { t: number; serverTime: number }]
  | [typeof MsgType.matchEnd, MatchEndMsg]
  | [typeof MsgType.error, { code: ErrorCode; message: string }]
  | [typeof MsgType.templates, (WaveTemplate | null)[]]
  | [typeof MsgType.queued, { elo: number }]
  | [typeof MsgType.matchFound, { matchId: string }]
  | [typeof MsgType.offerBot, Record<string, never>]
  | [typeof MsgType.cosmetics, EquippedPair]
  | [typeof MsgType.opponent, { connected: boolean; graceSeconds: number }];

const packr = new Packr({ useRecords: false, moreTypes: false });

export function encodeMsg(msg: ClientMsg | ServerMsg): Uint8Array {
  return packr.pack(msg);
}

export function decodeMsg<T extends ClientMsg | ServerMsg>(buf: Uint8Array): T {
  return packr.unpack(buf) as T;
}

/** The `hello` check of §8.1: null = accepted. */
export function checkHello(
  msg: unknown,
  protocolVersion: number,
): { code: ErrorCode; message: string } | null {
  if (!Array.isArray(msg) || msg[0] !== MsgType.hello || typeof msg[1] !== 'object' || !msg[1])
    return { code: 'BAD_REQUEST', message: 'The first message must be hello' };
  const v = (msg[1] as { protocolVersion?: unknown }).protocolVersion;
  if (v !== protocolVersion) return { code: 'VERSION', message: 'New version available — reload' };
  return null;
}

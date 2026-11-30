/**
 * Message envelope (TECH_PLAN §8.1–8.3): every message is a msgpackr-encoded array
 * `[type, payload]`. Shared by the server (P9), the network source and the local sim source.
 */
import { Packr } from 'msgpackr';
import type { Command } from '../commands';
import type { PlayerIdx, CommandResult } from '../types';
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
} as const;
export type MsgType = (typeof MsgType)[keyof typeof MsgType];

export interface WelcomeMsg {
  playerIdx: PlayerIdx;
  matchConfig: { seed: number; firstAttacker?: PlayerIdx; bot?: string | null };
  mapId: string;
  protocolVersion: number;
  serverTime: number;
}

export interface MatchEndMsg {
  winner: PlayerIdx | null;
  reason: string;
  score: [number, number];
  /** Per-round stats as produced by the simulation (`RoundResult[]`). */
  rounds: unknown[];
  eloDelta?: number;
  xpGained: number;
  unlocks: string[];
}

export type ClientMsg =
  | [typeof MsgType.hello, { protocolVersion: number; clientBuild: string }]
  | [typeof MsgType.cmd, { cid: number; command: Command }]
  | [typeof MsgType.heroInput, HeroInput[]]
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
  | [typeof MsgType.error, { code: string; message: string }];

const packr = new Packr({ useRecords: false, moreTypes: false });

export function encodeMsg(msg: ClientMsg | ServerMsg): Uint8Array {
  return packr.pack(msg);
}

export function decodeMsg<T extends ClientMsg | ServerMsg>(buf: Uint8Array): T {
  return packr.unpack(buf) as T;
}

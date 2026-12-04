import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../index';
import type { Command } from '../commands';
import { packIds, unpackIds } from './ids';
import { MsgType, decodeMsg, encodeMsg } from './messages';

describe('unit id ranges (UNIT_CONTROL v1.2 O8)', () => {
  it('keeps short lists and compresses long ones into ranges', () => {
    expect(packIds([5, 3, 9])).toEqual([5, 3, 9]);
    const ids = Array.from({ length: 40 }, (_, i) => 100 + i);
    expect(packIds(ids)).toEqual({ r: [100, 40] });
  });

  it('round-trips gaps, unsorted input and duplicates (ascending result)', () => {
    const ids = [30, 31, 32, 7, 8, 9, 10, 11, 12, 13, 14, 15, 50, 50, 51];
    const back = unpackIds(JSON.parse(JSON.stringify(packIds(ids))));
    expect(back).toEqual([...new Set(ids)].sort((a, b) => a - b));
  });

  it('rejects malformed or oversized ranges', () => {
    expect(unpackIds({ r: [1] })).toBeNull();
    expect(unpackIds({ r: [1, 0] })).toBeNull();
    expect(unpackIds({ r: [1, 1_000_000] })).toBeNull();
    expect(unpackIds('x')).toBeNull();
  });

  it('order commands round-trip through the message codec, ranges included', () => {
    const unitIds = Array.from({ length: 30 }, (_, i) => 10 + i) as never[];
    const cmd: Command = {
      t: 'order',
      kind: 'attackMove',
      unitIds,
      point: { x: 100.5, z: 80 },
      queue: true,
      formation: { p0: { x: 90, z: 80 }, p1: { x: 110, z: 80 }, preset: 'column', keep: true },
    };
    const m = decodeMsg(encodeMsg([MsgType.cmd, { cid: 1, command: cmd }]));
    expect(m).toEqual([MsgType.cmd, { cid: 1, command: cmd }]);
    expect(PROTOCOL_VERSION).toBe(7);
  });

  it('command results carry orderId and approx', () => {
    const res = { cid: 4, ok: true as const, orderId: 12, approx: { x: 10, z: 20 } };
    expect(decodeMsg(encodeMsg([MsgType.cmdResult, res]))).toEqual([MsgType.cmdResult, res]);
  });
});

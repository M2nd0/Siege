import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../index';
import { NET } from '../balance/client';
import { createRng } from '../rng';
import {
  MsgType,
  checkHello,
  decodeMsg,
  encodeMsg,
  type ClientMsg,
  type ServerMsg,
} from './messages';
import { makeRoomCode, normalizeRoomCode, parseGuestToken } from './rooms';

const input = { seq: 7, dt: 1 / 60, moveX: 1, moveZ: -1, yaw: 1.5, pitch: 0.2, buttons: 9 };

describe('message codecs (TECH_PLAN §8)', () => {
  it('round-trips every client message', () => {
    const msgs: ClientMsg[] = [
      [MsgType.hello, { protocolVersion: PROTOCOL_VERSION, clientBuild: 'x' }],
      [MsgType.cmd, { cid: 3, command: { t: 'ready' } }],
      [MsgType.heroInput, { inputs: [input], ack: 120 }],
      [MsgType.ping, { t: 12345 }],
      [MsgType.ack, { tick: 99 }],
    ];
    for (const m of msgs) expect(decodeMsg(encodeMsg(m))).toEqual(m);
  });

  it('round-trips every server message', () => {
    const msgs: ServerMsg[] = [
      [
        MsgType.welcome,
        {
          playerIdx: 1,
          matchConfig: {
            seed: 5,
            firstAttacker: 0,
            bot: null,
            equipped: [{ army_color: 'army_color_crimson' }, null],
          },
          mapId: 'blackforest',
          protocolVersion: PROTOCOL_VERSION,
          serverTime: 10,
        },
      ],
      [MsgType.snapshot, new Uint8Array([1, 2, 3, 250])],
      [MsgType.events, [{ t: 'phase', phase: 'PREP', round: 1 }]],
      [MsgType.cmdResult, { cid: 3, ok: false, reason: 'gold' }],
      [MsgType.pong, { t: 1, serverTime: 2 }],
      [
        MsgType.matchEnd,
        {
          winner: 0,
          reason: 'score',
          score: [3, 1],
          rounds: [],
          xpGained: 170,
          unlocks: ['army_color_crimson'],
          progress: {
            level: 2,
            levelBefore: 1,
            xpTotal: 560,
            baseXp: 120,
            challengeXp: 50,
            challenges: [
              {
                id: 'hero_kills',
                description: 'Kill 5 heroes',
                progress: 5,
                target: 5,
                completed: true,
                xp: 50,
              },
            ],
          },
        },
      ],
      [
        MsgType.cosmetics,
        [{ army_color: 'army_color_crimson', skin_knight: 'skin_knight_steel' }, null],
      ],
      [MsgType.error, { code: 'VERSION', message: 'm' }],
      [
        MsgType.templates,
        [{ units: { swordsman: 4 }, route: 'R1', target: 'core' }, null, null, null, null, null],
      ],
    ];
    for (const m of msgs) {
      const back = decodeMsg<ServerMsg>(encodeMsg(m));
      // Node's msgpackr returns a Buffer for binary payloads; browsers a Uint8Array.
      if (back[0] === MsgType.snapshot) back[1] = new Uint8Array(back[1]);
      expect(back).toEqual(m);
    }
  });

  it('checks the protocol version in hello', () => {
    const ok = [MsgType.hello, { protocolVersion: PROTOCOL_VERSION, clientBuild: 'x' }];
    expect(checkHello(ok, PROTOCOL_VERSION)).toBeNull();
    const old = [MsgType.hello, { protocolVersion: PROTOCOL_VERSION - 1, clientBuild: 'x' }];
    expect(checkHello(old, PROTOCOL_VERSION)?.code).toBe('VERSION');
    expect(checkHello([MsgType.ping, { t: 1 }], PROTOCOL_VERSION)?.code).toBe('BAD_REQUEST');
    expect(checkHello(null, PROTOCOL_VERSION)?.code).toBe('BAD_REQUEST');
  });
});

describe('room codes and guest tokens (TECH_PLAN §9.1)', () => {
  it('makes 6-char codes without O and I', () => {
    const rng = createRng(1);
    for (let i = 0; i < 200; i++) {
      const c = makeRoomCode((n) => rng.int(0, n - 1));
      expect(c).toHaveLength(NET.roomCodeLength);
      expect(c).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      expect(normalizeRoomCode(c.toLowerCase())).toBe(c);
    }
  });
  it('rejects malformed codes and tokens', () => {
    expect(normalizeRoomCode('ABC')).toBeNull();
    expect(normalizeRoomCode('ABCDE0')).toBeNull();
    expect(normalizeRoomCode('ABCDEO')).toBeNull();
    expect(parseGuestToken('guest:12345678-aaaa')).toBe('12345678-aaaa');
    expect(parseGuestToken('guest:')).toBeNull();
    expect(parseGuestToken('eyJhbGciOi')).toBeNull();
    expect(parseGuestToken(null)).toBeNull();
  });
});

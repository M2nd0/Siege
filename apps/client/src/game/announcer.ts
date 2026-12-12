/**
 * Announcement reducer (TECH_PLAN §14.2): the text lines with a sound cue. Every item triggers
 * once per occurrence: events are deduplicated by their entity or wave id and by round, so a
 * repeated or replayed event never announces twice.
 */
import { AUDIO, type PlayerIdx, type RouteId, type Side } from '@siege/shared';
import type { SimEvent } from '@siege/sim';

export type AnnounceKey =
  | 'wave_incoming'
  | 'wall_falling'
  | 'gate_breached'
  | 'core_low'
  | 'overtime'
  | 'tunnel_detected'
  | 'camp_alarm'
  | 'hero_slain'
  | 'victory'
  | 'defeat';

export interface AnnounceOut {
  key: AnnounceKey;
  text: string;
  tone: 'info' | 'good' | 'bad';
  /** Sound cue played with the text (a horn when there is no voice file). */
  cue: 'horn' | 'alarm';
}

export interface AnnouncerState {
  /** Occurrence keys already announced (`wave:3`, `breach:41:r2`, …). */
  done: Set<string>;
  round: number;
}

export const newAnnouncer = (): AnnouncerState => ({ done: new Set(), round: 0 });

export interface AnnouncerCtx {
  side: Side;
  me: PlayerIdx;
  typeOf(id: number): string | undefined;
  kindOf(id: number): string | undefined;
  routeName(r: RouteId): string;
}

const OUTER_WALLS = new Set(['map_wall', 'map_wall_weak']);
const GATES = new Set(['map_gate', 'map_inner_gate', 'gate']);

function once(s: AnnouncerState, key: string): boolean {
  if (s.done.has(key)) return false;
  s.done.add(key);
  return true;
}

/** Announcements caused by one event (the state is mutated in place). */
export function announceEvent(s: AnnouncerState, ev: SimEvent, ctx: AnnouncerCtx): AnnounceOut[] {
  switch (ev.t) {
    case 'phase': {
      s.round = ev.round;
      if (ev.phase === 'OVERTIME' && once(s, `overtime:${ev.round}`))
        return [{ key: 'overtime', text: 'Overtime! Core below 25 %', tone: 'bad', cue: 'alarm' }];
      return [];
    }
    case 'wave_incoming':
      if (ctx.side !== 'DEF' || !once(s, `wave:${ev.waveId}`)) return [];
      return [
        {
          key: 'wave_incoming',
          text: `Attackers incoming near ${ctx.routeName(ev.route)}`,
          tone: 'bad',
          cue: 'horn',
        },
      ];
    case 'breach': {
      if (!once(s, `breach:${ev.id}:${s.round}`)) return [];
      const t = ctx.typeOf(ev.id) ?? '';
      const att = ctx.side === 'ATT';
      if (GATES.has(t))
        return [
          {
            key: 'gate_breached',
            text: att ? 'Gate breached!' : 'The gate is breached!',
            tone: att ? 'good' : 'bad',
            cue: 'horn',
          },
        ];
      if (OUTER_WALLS.has(t) || t === '')
        return [
          {
            key: 'wall_falling',
            text: 'The wall is falling!',
            tone: att ? 'good' : 'bad',
            cue: 'alarm',
          },
        ];
      return [];
    }
    case 'tunnel_detected':
      if (ctx.side !== 'DEF') return [];
      return [{ key: 'tunnel_detected', text: 'Tunnel detected!', tone: 'bad', cue: 'alarm' }];
    case 'camp_alarm':
      // Sent to the attacker only and rate-limited by the sim (once per 10 s).
      if (ctx.side !== 'ATT') return [];
      return [{ key: 'camp_alarm', text: 'Camp under attack', tone: 'bad', cue: 'alarm' }];
    case 'death': {
      if (ctx.kindOf(ev.id) !== 'Hero' || !once(s, `hero:${ev.id}:${s.round}`)) return [];
      return [{ key: 'hero_slain', text: 'Hero slain', tone: 'info', cue: 'horn' }];
    }
    case 'match_end': {
      if (!once(s, 'match_end')) return [];
      const win = ev.winner !== null && ev.winner === ctx.me;
      return [
        {
          key: win ? 'victory' : 'defeat',
          text: win ? 'Victory' : 'Defeat',
          tone: win ? 'good' : 'bad',
          cue: 'horn',
        },
      ];
    }
    default:
      return [];
  }
}

/** "Core below 25 %": fed from snapshots, once per round. */
export function announceCore(
  s: AnnouncerState,
  hp: number,
  maxHp: number,
  round: number,
): AnnounceOut[] {
  if (maxHp <= 0 || hp <= 0 || hp / maxHp >= AUDIO.coreLowFraction) return [];
  if (!once(s, `core:${round}`)) return [];
  return [{ key: 'core_low', text: 'Core below 25 %', tone: 'bad', cue: 'alarm' }];
}

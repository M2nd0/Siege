/**
 * Dev URL parameters (TECH_PLAN §11.2, §15.4):
 * `?dev=local&bot=easy|medium|hard&side=att|def&seed=n&fast=1&latency=ms&jitter=ms&loss=p`
 * `&hero=knight|archer|mage|thief` picks the local hero at the start, `&autopilot=<level>` lets a bot drive the local player too (watch mode), `&shot=overview`
 * frames the named overview view for screenshots.
 */
import { HERO_CLASSES, type EquippedPair, type HeroClass, type PlayerIdx } from '@siege/shared';
import { CATALOG_BY_ID, type EquippedSet } from '@siege/shared/catalog';
import type { BotDifficulty } from '@siege/sim';
import type { NetParams } from './netSim';

export interface LocalParams {
  bot: BotDifficulty;
  /** Attacker of round 1; undefined = seeded coin flip. */
  firstAttacker?: PlayerIdx;
  seed: number;
  fast: boolean;
  autopilot: BotDifficulty | null;
  net: NetParams;
  shot: string | null;
  /** Dev: the local player's hero is picked at the start (e2e skips the short fast PREP). */
  hero: HeroClass | null;
  /** Dev: equipped cosmetics of both players, `?eq0=id,id&eq1=id`. */
  equipped: EquippedPair | null;
  /** Scripted tutorial match (`?tutorial=1`, TECH_PLAN §12.4). */
  tutorial: boolean;
  /** Editor playtest: id of a local draft map (`?draft=<id>`), see editor/drafts.ts. */
  draft: string | null;
  /** `?debug=units`: the unit debug overlay (UNIT_CONTROL v1.2 D1) is on from the start. */
  debug: boolean;
}

const LEVELS: readonly BotDifficulty[] = ['easy', 'medium', 'hard'];

const level = (v: string | null): BotDifficulty | null =>
  v && (LEVELS as readonly string[]).includes(v) ? (v as BotDifficulty) : null;

const num = (v: string | null, d: number, lo: number, hi: number): number => {
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

function equippedParam(v: string | null): EquippedSet | null {
  if (!v) return null;
  const out: EquippedSet = {};
  for (const id of v.split(',')) {
    const c = CATALOG_BY_ID.get(id);
    if (c) out[c.kind] = c.id;
  }
  return out;
}

export function isLocalDev(search: string): boolean {
  return new URLSearchParams(search).get('dev') === 'local';
}

export function parseLocalParams(search: string): LocalParams {
  const q = new URLSearchParams(search);
  const side = q.get('side');
  const tutorial = q.get('tutorial') === '1';
  return {
    draft: q.get('draft'),
    bot: tutorial ? 'easy' : (level(q.get('bot')) ?? 'medium'),
    firstAttacker: tutorial ? 0 : side === 'att' ? 0 : side === 'def' ? 1 : undefined,
    seed: Math.floor(num(q.get('seed'), Date.now() % 1e9, 0, 2 ** 31 - 1)),
    fast: q.get('fast') === '1',
    autopilot: level(q.get('autopilot')),
    net: {
      latency: num(q.get('latency'), 0, 0, 2000),
      jitter: num(q.get('jitter'), 0, 0, 1000),
      loss: num(q.get('loss'), 0, 0, 0.5),
    },
    shot: q.get('shot'),
    hero: (HERO_CLASSES as readonly string[]).includes(q.get('hero') ?? '')
      ? (q.get('hero') as HeroClass)
      : null,
    tutorial: q.get('tutorial') === '1',
    debug: q.get('debug') === 'units',
    equipped:
      q.has('eq0') || q.has('eq1')
        ? [equippedParam(q.get('eq0')), equippedParam(q.get('eq1'))]
        : null,
  };
}

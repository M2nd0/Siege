/** Stone wall pieces with damage stages (stage_0 intact … stage_2 breached) and rubble. */
import { Vector3 } from 'three';
import type { ModelBuilder } from '../lib/builder';
import { at, box, crenels, ball, stoneBlockWall, type Block } from '../lib/parts';
import { mulberry32 } from '../lib/rng';
import { P } from '../lib/gear';

export interface WallOpts {
  w: number;
  h: number;
  d: number;
  color: number;
  seed: number;
  /** Cracked / weak stone: darker mortar joints (extra dark inset band) and missing top blocks. */
  weak?: boolean;
  /** Rectangular opening (gate): half width and height. */
  opening?: { hw: number; h: number };
  trim?: boolean;
  crenel?: boolean;
}

const hash = (a: number, b: number, c: number): number =>
  mulberry32(a * 7919 + b * 104729 + c * 1299709)();

/** Adds the three damage stages and the rubble pile to `b` as nodes. */
export function addWallStages(b: ModelBuilder, o: WallOpts): void {
  const topH = o.crenel === false ? 0 : 0.7;
  const bodyH = o.h - topH;
  const stages = [0, 1, 2];
  for (const st of stages) {
    const node = `stage_${st}`;
    b.node(node, 'root', [0, 0, 0]);
    const blocks: Block[] = stoneBlockWall(o.w, bodyH, o.d, {
      color: o.color,
      seed: o.seed,
      skip: (r, c, x, y) => {
        if (o.opening && Math.abs(x) < o.opening.hw && y < o.opening.h) return true;
        if (st === 0) return o.weak ? y > bodyH - 1.2 && hash(o.seed, r, c) < 0.2 : false;
        const top = y / bodyH;
        const rnd = hash(o.seed + st, r, c);
        if (st === 1) return top > 0.55 && rnd < 0.28 + (top - 0.55) * 0.6;
        // stage 2: a breach in the middle plus a ragged top
        const breach = Math.abs(x) < o.w * 0.28 && top > 0.15 && rnd < 0.92;
        return breach || (top > 0.4 && rnd < 0.5);
      },
      shrink: (r, c) => (st === 2 ? 0.9 + hash(o.seed, r + 9, c) * 0.1 : 1),
    });
    b.add(
      'body',
      blocks.map((x) => x.geo),
      node,
    );
    if (o.opening) {
      b.add(
        'body',
        at(box(o.opening.hw * 2 + 0.7, 0.5, o.d * 0.98, o.color), 0, o.opening.h, 0),
        node,
      );
    }
    if (o.crenel !== false && st < 2) {
      b.add(
        'body',
        crenels(o.w, o.d, bodyH, o.color, Math.max(2, Math.round(o.w / 1.4))).filter(
          (_, i) => st === 0 || i % 2 === 0,
        ),
        node,
      );
    }
    if (o.trim !== false && st < 2) {
      // Team-coloured coping band at the top of the face and a plaque.
      b.add(
        'team_trim',
        at(box(o.w * 1.0, 0.16, o.d * 1.04, 0xffffff, 0), 0, bodyH - 0.1, 0),
        node,
      );
      b.add(
        'team_primary',
        [
          at(box(Math.min(1.2, o.w * 0.3), 1.1, 0.03, 0xffffff, 0), 0, bodyH - 2.2, o.d / 2 + 0.01),
          at(
            box(Math.min(1.2, o.w * 0.3), 1.1, 0.03, 0xffffff, 0),
            0,
            bodyH - 2.2,
            -o.d / 2 - 0.01,
          ),
        ].filter(() => !o.opening || o.w > 6),
        node,
      );
    }
  }
  addRubble(b, o);
}

export function addRubble(b: ModelBuilder, o: Pick<WallOpts, 'w' | 'd' | 'color' | 'seed'>): void {
  b.node('rubble', 'root', [0, 0, 0]);
  const rnd = mulberry32(o.seed + 99);
  const geos = [];
  const n = 14;
  for (let i = 0; i < n; i++) {
    const s = 0.25 + rnd() * 0.45;
    const g = box(
      s,
      s * (0.6 + rnd() * 0.5),
      s * (0.8 + rnd() * 0.4),
      o.color - (((rnd() * 20) | 0) << 8),
    );
    geos.push(
      at(
        g,
        (rnd() - 0.5) * o.w * 0.95,
        0,
        (rnd() - 0.5) * (o.d + 1.2),
        rnd() * 0.4,
        rnd() * 3,
        rnd() * 0.4,
      ),
    );
  }
  b.add('body', geos, 'rubble');
  void ball;
  void Vector3;
  void P;
}

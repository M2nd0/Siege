import { CellFlag, HERO, sampleHeight, type Layer, type Side } from '@siege/shared';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import type { CollisionBox, CollisionCircle, HeroEnv, HeroLink } from './controller';

/** Bottom of every collision box (below the moat floor). */
const BOX_BOTTOM = -10;

/** A structure blocks a hero of `side` (gates are open for their own side, §5.5). */
export function blocksHero(s: StructureEntity, side: Side): boolean {
  if (!s.alive || !s.blocks || s.rubble) return false;
  if (s.gate && (s.open || s.side === side)) return false;
  return true;
}

export function structureBox(s: StructureEntity): CollisionBox {
  return {
    id: s.id,
    x0: s.rect.x0,
    z0: s.rect.z0,
    x1: s.rect.x1,
    z1: s.rect.z1,
    y0: s.layer === 1 ? s.pos.y : BOX_BOTTOM,
    y1: s.pos.y + s.height,
  };
}

/**
 * `HeroEnv` over the authoritative world: boxes from the blocking structures on both nav layers
 * and the static bastion masonry, links from the nav grid (stairs, ladders, ramps).
 */
export function worldHeroEnv(world: World): HeroEnv {
  const nav = world.nav;
  const map = world.map;
  const N = map.size;
  const ww = nav.wallWalkHeight;
  const cell = (x: number, z: number): number =>
    Math.min(N - 1, Math.max(0, Math.floor(z))) * N + Math.min(N - 1, Math.max(0, Math.floor(x)));
  const surfaceY = (node: number): number =>
    nav.layerOf(node) === 1 ? ww : sampleHeight(map, nav.centerX(node), nav.centerZ(node));
  return {
    size: N,
    wallWalkHeight: ww,
    terrainHeight: (x, z) => sampleHeight(map, x, z),
    wallWalkAt: (x, z) => nav.walkable[nav.n + cell(x, z)] === 1,
    speedMult: (x, z) => nav.speedMult(cell(x, z)),
    boxes(x0, z0, x1, z1, side) {
      const out: CollisionBox[] = [];
      const seen = new Set<number>();
      const cx0 = Math.max(0, Math.floor(x0) - 1);
      const cz0 = Math.max(0, Math.floor(z0) - 1);
      const cx1 = Math.min(N - 1, Math.floor(x1) + 1);
      const cz1 = Math.min(N - 1, Math.floor(z1) + 1);
      for (let z = cz0; z <= cz1; z++) {
        for (let x = cx0; x <= cx1; x++) {
          const c = z * N + x;
          if (map.cellFlags[c]! & CellFlag.STATIC_BLOCKED) {
            out.push({ id: 0, x0: x, z0: z, x1: x + 1, z1: z + 1, y0: BOX_BOTTOM, y1: ww });
          }
          for (const layer of [0, 1] as const) {
            const s = nav.structureAt(layer * nav.n + c);
            if (!s || seen.has(s.id)) continue;
            seen.add(s.id);
            if (blocksHero(s, side)) out.push(structureBox(s));
          }
        }
      }
      return out;
    },
    blockers(x, z, r, side) {
      const out: CollisionCircle[] = [];
      world.grid.query(x, z, r + 2, (_i, u) => {
        if (!u.alive || u.side === side || u.move.link || u.underground) return;
        if (Math.hypot(u.pos.x - x, u.pos.z - z) > r + u.radius) return;
        out.push({
          id: u.id,
          x: u.pos.x,
          z: u.pos.z,
          r: u.radius,
          y0: u.pos.y,
          y1: u.pos.y + Math.max(HERO.height, 2 * u.radius),
        });
      });
      for (const h of world.heroList) {
        if (!h.alive || h.side === side || h.body.climb) continue;
        if (Math.hypot(h.pos.x - x, h.pos.z - z) > r + h.radius) continue;
        out.push({
          id: h.id,
          x: h.pos.x,
          z: h.pos.z,
          r: h.radius,
          y0: h.pos.y,
          y1: h.pos.y + HERO.height,
        });
      }
      return out;
    },
    linksAt(x, z, layer: Layer) {
      const node = layer * nav.n + cell(x, z);
      const out: HeroLink[] = [];
      for (const id of nav.linksFrom.get(node) ?? []) {
        const l = nav.links[id];
        if (!l) continue;
        out.push({
          id: l.id,
          kind: l.kind,
          attOnly: l.attOnly,
          from: { x: nav.centerX(l.from), y: surfaceY(l.from), z: nav.centerZ(l.from) },
          to: { x: nav.centerX(l.to), y: surfaceY(l.to), z: nav.centerZ(l.to) },
          toLayer: nav.layerOf(l.to),
        });
      }
      return out;
    },
  };
}

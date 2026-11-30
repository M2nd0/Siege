/**
 * `HeroEnv` for client prediction, built from the static map and the newest snapshot
 * (TECH_PLAN §8.4): terrain, wall-walk, bastion masonry and stairs from the map; boxes from the
 * visible structures; enemy units and heroes as blockers. Ladders and siege-tower ramps are
 * dynamic sim links the client does not know; server corrections cover them (DECISIONS P8).
 */
import {
  CellFlag,
  HERO,
  STRUCTURE_STATS,
  ViewFlag,
  rectOfBuilt,
  sampleHeight,
  type BuiltStructureType,
  type BuiltMap,
  type Layer,
  type Side,
  type StructureType,
  type ViewEntity,
} from '@siege/shared';
import {
  NavGrid,
  type CollisionBox,
  type CollisionCircle,
  type HeroEnv,
  type HeroLink,
} from '@siege/sim';

const BOX_BOTTOM = -10;

/** Collision radius (m) of an enemy entity. */
function radiusOf(e: ViewEntity): number {
  if (e.kind === 'Hero') return HERO.radius;
  switch (e.type) {
    case 'troll':
      return 1;
    case 'ram':
      return 1.2;
    case 'catapult':
      return 1.4;
    case 'siegeTower':
      return 2;
    default:
      return 0.45;
  }
}

interface Block {
  box: CollisionBox;
  gate: boolean;
  side: Side;
  open: boolean;
}

export interface ClientHeroEnv {
  env: HeroEnv;
  /** Rebuilds the structure and blocker lists from the newest snapshot entities. */
  refresh(entities: Iterable<ViewEntity>, ownSide: Side): void;
}

export function createClientHeroEnv(map: BuiltMap): ClientHeroEnv {
  const N = map.size;
  const nav = new NavGrid(map, new Map());
  for (const st of map.stairs) {
    nav.addLink(st.ground, nav.n + st.wall, 'stairs');
    nav.addLink(nav.n + st.wall, st.ground, 'stairs');
  }
  const ww = nav.wallWalkHeight;
  const cell = (x: number, z: number): number =>
    Math.min(N - 1, Math.max(0, Math.floor(z))) * N + Math.min(N - 1, Math.max(0, Math.floor(x)));
  const surfaceY = (node: number): number =>
    nav.layerOf(node) === 1 ? ww : sampleHeight(map, nav.centerX(node), nav.centerZ(node));

  let blocks: Block[] = [];
  let enemies: { id: number; x: number; z: number; y: number; r: number; hero: boolean }[] = [];
  let enemySide: Side = 'ATT';
  const defByKey = new Map<string, (typeof map.structures)[number]>();
  const key = (type: string, x: number, z: number): string =>
    `${type}|${Math.round(x * 2)}|${Math.round(z * 2)}`;
  for (const s of map.structures) defByKey.set(key(s.type, s.center.x, s.center.z), s);

  const env: HeroEnv = {
    size: N,
    wallWalkHeight: ww,
    terrainHeight: (x, z) => sampleHeight(map, x, z),
    wallWalkAt: (x, z) => nav.walkable[nav.n + cell(x, z)] === 1,
    speedMult: (x, z) => nav.speedMult(cell(x, z)),
    boxes(x0, z0, x1, z1, side) {
      const out: CollisionBox[] = [];
      const cx0 = Math.max(0, Math.floor(x0) - 1);
      const cz0 = Math.max(0, Math.floor(z0) - 1);
      const cx1 = Math.min(N - 1, Math.floor(x1) + 1);
      const cz1 = Math.min(N - 1, Math.floor(z1) + 1);
      for (let z = cz0; z <= cz1; z++) {
        for (let x = cx0; x <= cx1; x++) {
          if (map.cellFlags[z * N + x]! & CellFlag.STATIC_BLOCKED) {
            out.push({ id: 0, x0: x, z0: z, x1: x + 1, z1: z + 1, y0: BOX_BOTTOM, y1: ww });
          }
        }
      }
      for (const b of blocks) {
        const r = b.box;
        if (r.x1 < x0 || r.x0 > x1 || r.z1 < z0 || r.z0 > z1) continue;
        if (b.gate && (b.open || b.side === side)) continue;
        out.push(r);
      }
      return out;
    },
    blockers(x, z, r, side) {
      const out: CollisionCircle[] = [];
      if (side === enemySide) return out; // only the viewer's own side is predicted
      for (const e of enemies) {
        if (Math.hypot(e.x - x, e.z - z) > r + e.r) continue;
        out.push({
          id: e.id,
          x: e.x,
          z: e.z,
          r: e.r,
          y0: e.y,
          y1: e.y + Math.max(HERO.height, 2 * e.r),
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

  return {
    env,
    refresh(entities, ownSide) {
      const nextBlocks: Block[] = [];
      const nextEnemies: typeof enemies = [];
      const seenMap = new Set<string>();
      for (const e of entities) {
        if ((e.kind === 'Unit' || e.kind === 'Hero') && e.side !== ownSide) {
          if (e.flags & (ViewFlag.UNDERGROUND | ViewFlag.INVISIBLE)) continue;
          nextEnemies.push({
            id: e.id,
            x: e.x,
            y: e.y,
            z: e.z,
            r: radiusOf(e),
            hero: e.kind === 'Hero',
          });
        } else if (e.kind === 'Structure') {
          const st = STRUCTURE_STATS[e.type as StructureType];
          if (!st || !st.blocks || e.flags & ViewFlag.RUBBLE) continue;
          const def = defByKey.get(key(e.type, e.x, e.z));
          let rect;
          let height = st.height;
          if (def) {
            rect = def.rect;
            height = def.height;
            seenMap.add(key(e.type, e.x, e.z));
          } else {
            rect = rectOfBuilt(e.type as BuiltStructureType, e.x, e.z, e.yaw);
          }
          nextBlocks.push({
            box: {
              id: e.id,
              x0: rect.x0,
              z0: rect.z0,
              x1: rect.x1,
              z1: rect.z1,
              y0: e.layer === 1 ? e.y : BOX_BOTTOM,
              y1: e.y + height,
            },
            gate: st.gate,
            side: e.side,
            open: (e.flags & ViewFlag.OPEN) !== 0,
          });
        }
      }
      // Map structures not (yet) in view: assume they stand (they are never invisible walls).
      for (const [k, def] of defByKey) {
        if (seenMap.has(k) || def.type === 'core') continue;
        const st = STRUCTURE_STATS[def.type];
        if (!st.blocks) continue;
        nextBlocks.push({
          box: {
            id: 0,
            x0: def.rect.x0,
            z0: def.rect.z0,
            x1: def.rect.x1,
            z1: def.rect.z1,
            y0: def.wallWalk ? ww - def.height : BOX_BOTTOM,
            y1: def.height,
          },
          gate: st.gate,
          side: 'DEF',
          open: false,
        });
      }
      blocks = nextBlocks;
      enemies = nextEnemies;
      enemySide = ownSide === 'ATT' ? 'DEF' : 'ATT';
    },
  };
}

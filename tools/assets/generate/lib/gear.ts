/** Hand-held gear and headgear shared by all humanoids. Items are authored with the grip (or
 *  head centre) at the origin and the long axis along +Y; `place` puts them on a bone. */
import { Vector3 } from 'three';
import type { MatName } from './builder';
import type { Bone, Humanoid } from './humanoid';
import { at, ball, bevelBox, box, crystal, cyl, extrude, lathe, rope, banner, type Geo } from './parts';

export interface Part {
  mat: MatName;
  geo: Geo;
}
export type Item = Part[];

export const P = {
  steel: 0xb9c1c9,
  darkSteel: 0x6c727a,
  iron: 0x4a4e55,
  wood: 0x7a5230,
  darkWood: 0x4b3220,
  leather: 0x5c4028,
  rope: 0xb59a6a,
  gold: 0xd4a53a,
  cloth: 0x2f4a2a,
  white: 0xe8e4da,
  skin: 0xd9b08c,
  dark: 0x22201e,
  purple: 0x3b2d6b,
  stone: 0x8d8a83,
} as const;

/** Places an item on a bone at offset (metres, scaled by the humanoid) with a rotation. */
export function place(
  h: Humanoid,
  bone: Bone,
  item: Item,
  off: [number, number, number] = [0, 0, 0],
  rot: [number, number, number] = [0, 0, 0],
  s = 1,
): void {
  const k = h.spec.scale;
  const base = h.J[bone];
  for (const part of item)
    h.add(
      part.mat,
      at(part.geo, base.x + off[0] * k, base.y + off[1] * k, base.z + off[2] * k, rot[0], rot[1], rot[2], s * k),
      bone,
    );
}

export const sword = (len = 0.85, color: number = P.steel): Item => [
  { mat: 'metal', geo: extrude([[-0.03, 0], [0.03, 0], [0.018, len], [0, len + 0.08], [-0.018, len]], 0.012, color) },
  { mat: 'metal', geo: box(0.2, 0.03, 0.04, P.darkSteel) },
  { mat: 'body', geo: at(cyl(0.02, 0.02, 0.14, P.leather, 6), 0, -0.14, 0) },
  { mat: 'metal', geo: at(ball(0.03, P.gold, 5), 0, -0.16, 0) },
];

export const greatsword = (): Item => [
  { mat: 'metal', geo: extrude([[-0.05, 0], [0.05, 0], [0.03, 1.15], [0, 1.28], [-0.03, 1.15]], 0.02, P.steel) },
  { mat: 'metal', geo: box(0.42, 0.05, 0.06, P.darkSteel) },
  { mat: 'body', geo: at(cyl(0.025, 0.025, 0.32, P.leather, 6), 0, -0.3, 0) },
  { mat: 'metal', geo: at(ball(0.05, P.gold, 6), 0, -0.34, 0) },
];

export const dagger = (): Item => sword(0.28, P.steel).map((p) => ({ ...p, geo: p.geo }));

export const mace = (): Item => [
  { mat: 'body', geo: cyl(0.025, 0.03, 0.6, P.darkWood, 6) },
  { mat: 'metal', geo: at(ball(0.09, P.darkSteel, 6), 0, 0.64, 0) },
];

export const spear = (len = 1.9): Item => [
  { mat: 'body', geo: at(cyl(0.02, 0.025, len, P.wood, 6), 0, -0.4, 0) },
  { mat: 'metal', geo: at(cyl(0, 0.045, 0.22, P.steel, 6), 0, len - 0.4, 0) },
];

export const roundShield = (r = 0.3, trim = true): Item => [
  { mat: 'body', geo: at(cyl(r, r, 0.04, P.wood, 12), 0, 0, 0, Math.PI / 2) },
  ...(trim ? [{ mat: 'team_primary' as MatName, geo: at(cyl(r * 0.78, r * 0.78, 0.05, 0xffffff, 12, 0), 0, 0, 0, Math.PI / 2) }] : []),
  { mat: 'metal', geo: at(ball(r * 0.22, P.darkSteel, 6), 0, 0, 0.04) },
];

/** Tall flat shield facing +Z when held at the origin. */
export const towerShield = (w = 0.7, h = 1.15): Item => [
  { mat: 'body', geo: at(bevelBox(w, h, 0.07, 0.02, P.wood), 0, -h / 2, 0) },
  { mat: 'team_primary', geo: at(box(w * 0.7, h * 0.8, 0.08, 0xffffff, 0), 0, -h * 0.45, 0) },
  { mat: 'metal', geo: at(bevelBox(w * 1.02, 0.07, 0.09, 0.01, P.darkSteel), 0, -h, 0) },
  { mat: 'metal', geo: at(bevelBox(w * 1.02, 0.07, 0.09, 0.01, P.darkSteel), 0, -0.07, 0) },
];

export const kiteShield = (): Item => [
  { mat: 'metal', geo: extrude([[-0.26, 0], [0.26, 0], [0.24, -0.4], [0, -0.95], [-0.24, -0.4]], 0.06, P.darkSteel, 0.01) },
  { mat: 'team_primary', geo: extrude([[-0.19, -0.05], [0.19, -0.05], [0.17, -0.4], [0, -0.8], [-0.17, -0.4]], 0.075, 0xffffff) },
  { mat: 'glow_gold', geo: at(ball(0.04, P.gold, 5), 0, -0.3, 0.05) },
];

export const longbow = (len = 1.3): Item => {
  const parts: Item = [];
  const segs = 6;
  const pts: Vector3[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs - 0.5;
    pts.push(new Vector3(0, t * len, -0.18 * (1 - 4 * t * t) * 0.9 + 0.0));
  }
  for (let i = 0; i < segs; i++) parts.push({ mat: 'body', geo: rope(pts[i]!, pts[i + 1]!, 0.022, P.wood) });
  parts.push({ mat: 'cloth', geo: rope(pts[0]!, pts[segs]!, 0.006, P.rope) });
  return parts;
};

export const crossbow = (): Item => [
  { mat: 'body', geo: at(box(0.07, 0.07, 0.7, P.darkWood), 0, 0, 0) },
  { mat: 'body', geo: at(box(0.7, 0.04, 0.05, P.wood), 0, 0.02, 0.33) },
  { mat: 'metal', geo: at(box(0.04, 0.04, 0.2, P.iron), 0, 0.07, 0.3) },
  { mat: 'cloth', geo: at(box(0.62, 0.01, 0.01, P.rope), 0, 0.045, 0.26) },
];

export const quiver = (): Item => [
  { mat: 'body', geo: at(cyl(0.07, 0.06, 0.45, P.leather, 7), 0, -0.2, 0, 0.25) },
  ...[-0.03, 0, 0.03].map((x) => ({
    mat: 'metal' as MatName,
    geo: at(cyl(0.006, 0.006, 0.12, P.white, 4), x, 0.28, -0.03, 0.25),
  })),
];

export const staff = (len = 1.9, orb: MatName = 'glow_magic'): Item => [
  { mat: 'body', geo: at(cyl(0.025, 0.03, len, P.darkWood, 6), 0, -len * 0.4, 0) },
  { mat: 'metal', geo: at(cyl(0.07, 0.02, 0.1, P.gold, 6), 0, len * 0.6 - 0.1, 0) },
  { mat: orb, geo: at(crystal(0.09, 0.3, 0xffffff), 0, len * 0.6, 0) },
];

export const shovel = (): Item => [
  { mat: 'body', geo: at(cyl(0.022, 0.022, 1.2, P.wood, 6), 0, -0.3, 0) },
  { mat: 'metal', geo: at(bevelBox(0.2, 0.3, 0.025, 0.01, P.iron), 0, -0.55, 0.0) },
];

export const lantern = (): Item => [
  { mat: 'metal', geo: cyl(0.045, 0.05, 0.14, P.iron, 6) },
  { mat: 'glow_gold', geo: at(ball(0.04, 0xffffff, 5), 0, 0.07, 0) },
  { mat: 'metal', geo: at(cyl(0, 0.055, 0.04, P.iron, 6), 0, 0.15, 0) },
];

export const censer = (): Item => [
  { mat: 'metal', geo: at(lathe([[0, 0], [0.07, 0.02], [0.09, 0.08], [0.05, 0.12], [0, 0.13]], P.gold, 8), 0, -0.14, 0) },
  { mat: 'glow_gold', geo: at(ball(0.035, 0xffffff, 5), 0, -0.06, 0) },
  { mat: 'cloth', geo: rope(new Vector3(0, 0, 0), new Vector3(0, -0.12, 0), 0.006, P.rope) },
];

export const torchItem = (): Item => [
  { mat: 'body', geo: cyl(0.025, 0.03, 0.8, P.darkWood, 6) },
  { mat: 'glow_fire', geo: at(crystal(0.09, 0.28, 0xffffff), 0, 0.78, 0) },
];

// ---------------------------------------------------------------- headgear (centre at head ball)

export const kettleHelm = (c: number = P.darkSteel): Item => [
  { mat: 'metal', geo: at(lathe([[0.0, 0.1], [0.12, 0.04], [0.15, 0], [0.2, -0.02], [0.2, 0.0]], c, 8), 0, -0.02, 0, 0, 0, 0, 0.9) },
  { mat: 'metal', geo: at(ball(0.12, c, 8), 0, 0.01, 0) },
];
export const nasalHelm = (c: number = P.steel): Item => [
  { mat: 'metal', geo: at(ball(0.118, c, 8), 0, 0.03, 0) },
  { mat: 'metal', geo: at(box(0.03, 0.11, 0.02, c), 0, -0.06, 0.115) },
];
export const greatHelm = (c: number = P.steel, plume = true): Item => [
  { mat: 'metal', geo: at(cyl(0.12, 0.13, 0.27, c, 10), 0, -0.14, 0) },
  { mat: 'metal', geo: at(cyl(0, 0.12, 0.07, c, 10), 0, 0.11, 0) },
  { mat: 'body', geo: at(box(0.17, 0.02, 0.02, P.dark), 0, 0.02, 0.125) },
  ...(plume ? [{ mat: 'team_primary' as MatName, geo: at(extrude([[-0.02, 0], [0.02, 0], [0.04, 0.2], [0.0, 0.3], [-0.04, 0.2]], 0.04, 0xffffff), 0, 0.15, -0.04, -0.4) }] : []),
];
export const hood = (c: number = P.cloth): Item => [
  { mat: 'cloth', geo: at(cyl(0, 0.15, 0.24, c, 8), 0, -0.02, -0.02, -0.15) },
  { mat: 'cloth', geo: at(ball(0.125, c, 8), 0, 0.0, -0.02) },
];
export const cowl = (c: number = P.dark): Item => [
  { mat: 'cloth', geo: at(ball(0.125, c, 8), 0, 0.0, -0.02) },
  { mat: 'cloth', geo: at(lathe([[0.07, 0.0], [0.17, -0.1], [0.2, -0.2]], c, 8), 0, -0.02, -0.01) },
  { mat: 'cloth', geo: at(box(0.19, 0.05, 0.03, P.dark), 0, 0.0, 0.1) },
];
export const wizardHat = (c: number = P.purple): Item => [
  { mat: 'cloth', geo: at(cyl(0.2, 0.2, 0.025, c, 10), 0, 0.08, 0) },
  { mat: 'cloth', geo: at(cyl(0, 0.12, 0.38, c, 10), 0, 0.09, 0, -0.18) },
  { mat: 'team_trim', geo: at(cyl(0.125, 0.125, 0.04, 0xffffff, 10, 0), 0, 0.1, 0) },
];
export const mitre = (): Item => [
  { mat: 'cloth', geo: at(extrude([[-0.1, 0], [0.1, 0], [0.07, 0.28], [0, 0.34], [-0.07, 0.28]], 0.12, P.white), 0, 0.07, 0) },
  { mat: 'team_primary', geo: at(box(0.04, 0.26, 0.13, 0xffffff, 0), 0, 0.08, 0) },
];
export const bandana = (): Item => [
  { mat: 'team_primary', geo: at(cyl(0.122, 0.122, 0.05, 0xffffff, 8, 0), 0, 0.06, 0) },
];
export const miningHelm = (): Item => [
  { mat: 'metal', geo: at(ball(0.125, P.darkSteel, 8), 0, 0.03, 0) },
  { mat: 'glow_gold', geo: at(ball(0.03, 0xffffff, 5), 0, 0.09, 0.12) },
];
export const trollTusks = (): Item => [
  { mat: 'body', geo: at(cyl(0, 0.025, 0.1, 0xe8dcc0, 5), 0.06, -0.07, 0.1, 0.3) },
  { mat: 'body', geo: at(cyl(0, 0.025, 0.1, 0xe8dcc0, 5), -0.06, -0.07, 0.1, 0.3) },
];

export function placeHead(h: Humanoid, item: Item): void {
  const j = h.J.head;
  const k = h.spec.scale;
  for (const p of item) h.add(p.mat, at(p.geo, j.x, j.y + 0.14 * k, j.z + 0.01 * k, 0, 0, 0, k), 'head');
}

/** Long robe from chest down to just above the ground (lathe), bound to the pelvis. */
export function robe(h: Humanoid, color: number, flare = 0.34): void {
  const k = h.spec.scale;
  const prof: [number, number][] = [
    [flare + 0.04, 0.05],
    [flare, 0.12],
    [0.25, 0.6],
    [0.2, 1.0],
    [0.17, 1.2],
  ];
  const g = lathe(prof.map(([r, y]) => [r * k, y * k] as [number, number]), color, 10);
  h.add('cloth', g, 'pelvis');
  h.add('team_trim', at(cyl(flare * k + 0.045 * k, flare * k + 0.045 * k, 0.05 * k, 0xffffff, 10, 0), 0, 0.1 * k, 0), 'pelvis');
}

/** Cape hanging from the shoulders down the back (cloth plane + collar), bound to the chest. */
export function cape(h: Humanoid, color: number, len = 1.0, w = 0.5): void {
  const k = h.spec.scale;
  const c = h.J.chest;
  h.add('cloth', at(banner(w * k, len * k, color), c.x, h.J.neck.y, c.z - 0.13 * k), 'chest');
  h.add('team_trim', at(banner(w * 0.95 * k, 0.08 * k, 0xffffff), c.x, h.J.neck.y - len * k + 0.08 * k, c.z - 0.135 * k), 'chest');
}

export { banner };

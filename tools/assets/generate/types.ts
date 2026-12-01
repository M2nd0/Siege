import type { AnimationClip, Group } from 'three';

export type Category = 'unit' | 'hero' | 'siege' | 'struct' | 'castle' | 'env' | 'proj';

export interface Built {
  root: Group;
  clips?: AnimationClip[];
}

export interface ModelDef {
  /** Logical asset ID (`unit.swordsman`, `struct.arrowTower`, …). */
  id: string;
  category: Category;
  /** Short description for assets-src/README.md. */
  note: string;
  build(): Built;
}

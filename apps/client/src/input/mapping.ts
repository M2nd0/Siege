/**
 * Pure commander input mapping (TECH_PLAN §11.4): which mouse button does what, what a left
 * click means for the current selection, camera drag maths and the Q "same type" selection.
 * No DOM, no Three.js, so it is unit-tested in `__tests__/inputMapping.test.ts`.
 */
import { CAMERA } from '@siege/shared';

/**
 * LMB = select (or the target of a pending command), RMB = order (click) / line formation
 * (drag), MMB drag = pan, Alt + MMB drag = rotate (UNIT_CONTROL v1.2 §3/§4, DECISIONS U5).
 */
export type MouseRole = 'primary' | 'order' | 'pan' | 'rotate' | null;

export function mouseRole(button: number, alt = false): MouseRole {
  if (button === 0) return 'primary';
  if (button === 1) return alt ? 'rotate' : 'pan';
  if (button === 2) return 'order';
  return null;
}

/** What is under the cursor on a left click. */
export type ClickTarget = 'ownUnit' | 'ownStructure' | 'enemy' | 'neutral' | 'ground';

export type ClickAction = 'select' | 'toggle' | 'remove' | 'clear' | 'none';

export interface Mods {
  shift: boolean;
  ctrl: boolean;
}

/**
 * Left click without a drag (S1): selects the clicked entity; Shift toggles an own unit in the
 * selection, Ctrl removes it; an empty ground click clears (unless a modifier is held).
 */
export function leftClickAction(target: ClickTarget, mods: Mods): ClickAction {
  if (target === 'ground') return mods.shift || mods.ctrl ? 'none' : 'clear';
  if (target === 'ownUnit') return mods.ctrl ? 'remove' : mods.shift ? 'toggle' : 'select';
  return mods.shift || mods.ctrl ? 'none' : 'select';
}

/**
 * Box / click result (S1): plain = replace, Shift = add, Ctrl = remove. `toggle` (single
 * Shift-click) flips each picked id instead of adding.
 */
export function boxResult(
  current: ReadonlySet<number>,
  picked: readonly number[],
  mods: Mods | boolean,
  toggle = false,
): Set<number> {
  const m: Mods = typeof mods === 'boolean' ? { shift: mods, ctrl: false } : mods;
  if (m.ctrl) {
    const next = new Set(current);
    for (const id of picked) next.delete(id);
    return next;
  }
  if (!m.shift) return new Set(picked);
  const next = new Set(current);
  for (const id of picked) {
    if (toggle && next.has(id)) next.delete(id);
    else next.add(id);
  }
  return next;
}

/** A right press that moves farther than this (px) is a formation line, not a point order. */
export const LINE_DRAG_PX = 8;

/** Yaw change (rad) for a horizontal RMB drag of `dxPx`; `invert` flips the direction. */
export function rotateDelta(dxPx: number, invert: boolean): number {
  return dxPx * CAMERA.dragRotatePerPx * (invert ? -1 : 1);
}

/**
 * Camera-space pan (m) for an MMB drag of (`dxPx`, `dyPx`) at camera height `height`:
 * the map follows the cursor ("grab" pan), so dragging right moves the view left.
 */
export function dragPan(
  dxPx: number,
  dyPx: number,
  height: number,
): { right: number; forward: number } {
  const k = CAMERA.dragPanPerPx * height;
  return { right: -dxPx * k, forward: dyPx * k };
}

/** Q: own units on screen whose type is one of the selected units' types. */
export function sameTypeIds(
  selectedTypes: ReadonlySet<string>,
  onScreen: readonly { id: number; type: string }[],
): number[] {
  return onScreen.filter((u) => selectedTypes.has(u.type)).map((u) => u.id);
}

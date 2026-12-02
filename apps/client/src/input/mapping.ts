/**
 * Pure commander input mapping (TECH_PLAN §11.4): which mouse button does what, what a left
 * click means for the current selection, camera drag maths and the Q "same type" selection.
 * No DOM, no Three.js, so it is unit-tested in `__tests__/inputMapping.test.ts`.
 */
import { CAMERA } from '@siege/shared';

/** LMB = select / order, MMB drag = pan, RMB drag = rotate. */
export type MouseRole = 'primary' | 'pan' | 'rotate' | null;

export function mouseRole(button: number): MouseRole {
  if (button === 0) return 'primary';
  if (button === 1) return 'pan';
  if (button === 2) return 'rotate';
  return null;
}

/** What is under the cursor on a left click. */
export type ClickTarget = 'ownUnit' | 'ownStructure' | 'enemy' | 'neutral' | 'ground';

export type ClickAction =
  | 'select' // replace the selection with the clicked entity
  | 'add' // add the clicked unit to the selection (Shift, never removes)
  | 'move' // move the selected units to the ground point
  | 'attack' // selected units attack the clicked enemy
  | 'clear' // empty the selection
  | 'none';

/**
 * Left click without a drag. `hasUnits` = own units (or the own hero) are selected.
 * Shift only ever adds own units; it never issues an order and never clears.
 */
export function leftClickAction(
  target: ClickTarget,
  hasUnits: boolean,
  shift: boolean,
): ClickAction {
  switch (target) {
    case 'ownUnit':
      return shift ? 'add' : 'select';
    case 'enemy':
      if (shift) return 'none';
      return hasUnits ? 'attack' : 'select';
    case 'ownStructure':
    case 'neutral':
      return shift ? 'none' : 'select';
    case 'ground':
      if (shift) return 'none';
      return hasUnits ? 'move' : 'clear';
  }
}

/** Box select result: Shift adds to the selection (never toggles off), else replaces. */
export function boxResult(
  current: ReadonlySet<number>,
  picked: readonly number[],
  shift: boolean,
): Set<number> {
  const next = shift ? new Set(current) : new Set<number>();
  for (const id of picked) next.add(id);
  return next;
}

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

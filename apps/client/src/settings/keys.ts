/**
 * Key bindings (TECH_PLAN §11.7). Every rebindable action has a default `KeyboardEvent.code`;
 * overrides live in localStorage (`siege.keys`). Conflicts are checked within the same mode
 * (`both` collides with every mode). Escape and the digit/mouse controls are fixed.
 */
export type KeyMode = 'commander' | 'hero' | 'both';

export interface ActionDef {
  id: string;
  label: string;
  mode: KeyMode;
  def: string;
  /** Needs Ctrl (Cmd) held; the same letter without Ctrl is a different binding. */
  ctrl?: boolean;
}

export const ACTIONS = [
  { id: 'toggleHero', label: 'Enter / exit hero mode', mode: 'both', def: 'KeyF' },
  { id: 'camHero', label: 'Camera to hero', mode: 'commander', def: 'Space' },
  { id: 'camCore', label: 'Camera to core', mode: 'commander', def: 'KeyC' },
  { id: 'camLast', label: 'Camera to last attacked area', mode: 'commander', def: 'KeyX' },
  { id: 'scoreboard', label: 'Scoreboard', mode: 'both', def: 'Tab' },
  { id: 'attackMove', label: 'Attack-move', mode: 'commander', def: 'KeyA' },
  { id: 'patrol', label: 'Patrol', mode: 'commander', def: 'KeyP' },
  { id: 'guard', label: 'Guard', mode: 'commander', def: 'KeyG' },
  { id: 'stop', label: 'Stop', mode: 'commander', def: 'KeyS' },
  { id: 'hold', label: 'Hold position', mode: 'commander', def: 'KeyH' },
  { id: 'selectSameType', label: 'Select same type on screen', mode: 'commander', def: 'KeyQ' },
  { id: 'selectIdle', label: 'Select all idle units', mode: 'commander', def: 'Period' },
  { id: 'selectArmy', label: 'Select all army', mode: 'commander', def: 'KeyA', ctrl: true },
  {
    id: 'formationPreset',
    label: 'Cycle formation (while dragging)',
    mode: 'commander',
    def: 'KeyV',
  },
  { id: 'rotateBuild', label: 'Rotate build ghost', mode: 'commander', def: 'KeyR' },
  { id: 'heroForward', label: 'Move forward', mode: 'hero', def: 'KeyW' },
  { id: 'heroBack', label: 'Move back', mode: 'hero', def: 'KeyS' },
  { id: 'heroLeft', label: 'Move left', mode: 'hero', def: 'KeyA' },
  { id: 'heroRight', label: 'Move right', mode: 'hero', def: 'KeyD' },
  { id: 'heroJump', label: 'Jump', mode: 'hero', def: 'Space' },
  { id: 'heroSprint', label: 'Sprint / dodge', mode: 'hero', def: 'ShiftLeft' },
  { id: 'abilityQ', label: 'Ability 1', mode: 'hero', def: 'KeyQ' },
  { id: 'abilityE', label: 'Ability 2', mode: 'hero', def: 'KeyE' },
  { id: 'abilityR', label: 'Ultimate', mode: 'hero', def: 'KeyR' },
  { id: 'wheelCommand', label: 'Command wheel (hold)', mode: 'hero', def: 'KeyG' },
  { id: 'wheelPurchase', label: 'Purchase wheel (hold)', mode: 'hero', def: 'KeyB' },
] as const satisfies readonly ActionDef[];

export type ActionId = (typeof ACTIONS)[number]['id'];

/** Actions that intentionally share a key in the same mode (none since the WASD pan was removed). */
const SHARED_OK: readonly [ActionId, ActionId][] = [];

const KEY = 'siege.keys';
const DEFS = new Map<string, ActionDef>(ACTIONS.map((a) => [a.id, a]));
let overrides: Partial<Record<ActionId, string>> | null = null;
const listeners = new Set<() => void>();

function load(): Partial<Record<ActionId, string>> {
  if (overrides) return overrides;
  overrides = {};
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      const o = JSON.parse(raw) as Record<string, unknown>;
      for (const [k, v] of Object.entries(o))
        if (DEFS.has(k) && typeof v === 'string' && v) overrides[k as ActionId] = v;
    }
  } catch {
    /* corrupt or blocked storage: defaults */
  }
  return overrides;
}

function save(): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(load()));
  } catch {
    /* ignore */
  }
  for (const l of listeners) l();
}

export const onKeysChanged = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

/** The key code bound to `a`. */
export function keyOf(a: ActionId): string {
  return load()[a] ?? DEFS.get(a)!.def;
}

/** Sprint accepts either Shift key while it is bound to a Shift. */
export function matches(a: ActionId, code: string): boolean {
  const k = keyOf(a);
  if (k === code) return true;
  return a === 'heroSprint' && k.startsWith('Shift') && code.startsWith('Shift');
}

const overlaps = (a: KeyMode, b: KeyMode): boolean => a === 'both' || b === 'both' || a === b;

/** Another action in an overlapping mode that already uses `code`, or null. */
export function findConflict(a: ActionId, code: string): ActionDef | null {
  const me = DEFS.get(a)!;
  for (const o of ACTIONS) {
    if (o.id === a || !overlaps(me.mode, o.mode) || keyOf(o.id) !== code) continue;
    if (!!(o as ActionDef).ctrl !== !!me.ctrl) continue;
    if (SHARED_OK.some(([x, y]) => (x === a && y === o.id) || (y === a && x === o.id))) continue;
    return o;
  }
  return null;
}

/** Rebinds `a`. Returns the conflicting action's label when rejected. */
export function setKey(a: ActionId, code: string): { ok: true } | { ok: false; conflict: string } {
  const c = findConflict(a, code);
  if (c) return { ok: false, conflict: c.label };
  load()[a] = code;
  save();
  return { ok: true };
}

export function resetKeys(): void {
  overrides = {};
  save();
}

/** Test hook: drop the cache so the next read hits storage again. */
export function reloadKeys(): void {
  overrides = null;
}

/** Button text of an action's key ("Ctrl+A" for ctrl bindings). */
export const actionKeyLabel = (a: ActionId): string =>
  (DEFS.get(a)!.ctrl ? 'Ctrl+' : '') + keyLabel(keyOf(a));

export const keyLabel = (code: string): string =>
  code
    .replace('Period', '.')
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .replace('Left', ' L')
    .replace('Right', ' R');

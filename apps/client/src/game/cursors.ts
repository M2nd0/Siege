/**
 * Cursors per commander action (UNIT_CONTROL v1.2 K7): normal, move, attack-move, attack,
 * patrol, guard, invalid. Flat glyphs as SVG data URLs, coloured from the UI tokens (the same
 * colours as the order markers: green move, red fight / attack, yellow patrol, blue guard).
 */
export type CursorKind =
  'normal' | 'move' | 'attackMove' | 'attack' | 'patrol' | 'guard' | 'invalid';

const FALLBACK: Record<CursorKind, string> = {
  normal: 'default',
  move: 'pointer',
  attackMove: 'crosshair',
  attack: 'crosshair',
  patrol: 'crosshair',
  guard: 'crosshair',
  invalid: 'not-allowed',
};

const TOKEN: Record<Exclude<CursorKind, 'normal'>, string> = {
  move: '--c-good',
  attackMove: '--c-bad',
  attack: '--c-bad',
  patrol: '--c-ember',
  guard: '--c-def',
  invalid: '--c-text-dim',
};

const SHAPE: Record<Exclude<CursorKind, 'normal'>, string> = {
  move: '<path d="M16 3L24 12H19V20H13V12H8Z"/><circle cx="16" cy="26" r="3"/>',
  attackMove: '<path d="M14 4H18V13H27V17H18V28H14V17H5V13H14Z"/><circle cx="16" cy="15" r="3"/>',
  attack: '<path d="M14 2H18V11H30V15H18V30H14V15H2V11H14Z"/>',
  patrol: '<path d="M4 10H22V5L29 12L22 19V14H4Z"/><path d="M28 22H10V17L3 24L10 31V26H28Z"/>',
  guard: '<path d="M16 3L27 7V16C27 23 22 27 16 30C10 27 5 23 5 16V7Z"/>',
  invalid: '<path d="M6 10L10 6L16 12L22 6L26 10L20 16L26 22L22 26L16 20L10 26L6 22L12 16Z"/>',
};

const cache = new Map<CursorKind, string>();

/** CSS `cursor` value for a kind. */
export function cursorFor(k: CursorKind): string {
  if (k === 'normal') return FALLBACK.normal;
  const hit = cache.get(k);
  if (hit) return hit;
  let colour = '';
  let outline = '';
  try {
    const cs = getComputedStyle(document.documentElement);
    colour = cs.getPropertyValue(TOKEN[k]).trim();
    outline = cs.getPropertyValue('--c-oak-900').trim();
  } catch {
    /* no DOM */
  }
  if (!colour) return FALLBACK[k];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
    `<g fill="${colour}" stroke="${outline}" stroke-width="1.5" paint-order="stroke">${SHAPE[k]}</g></svg>`;
  const css = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}") 16 16, ${FALLBACK[k]}`;
  cache.set(k, css);
  return css;
}

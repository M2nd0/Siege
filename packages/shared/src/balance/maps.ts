/** Map documents and the map editor (docs/MAP_EDITOR_PLAN.md, D1, D4, D10). */
export const MAP_LIMITS = {
  /** Map side in metres = nav cells per side. Fixed for every map (TECH_PLAN §4). */
  size: 256,
  /** Largest canonical JSON size of one map document, bytes. */
  maxDocumentBytes: 1_000_000,
  minTitleLength: 3,
  maxTitleLength: 40,
  maxDescriptionLength: 500,
  /** Editor brush: height change per click, metres, and the brush radius, metres. */
  brushHeightStep: 0.5,
  brushRadius: 4,
} as const;

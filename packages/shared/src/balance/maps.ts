/** Map documents and the map editor (docs/MAP_EDITOR_PLAN.md, D1, D4, D10). */
export const MAP_LIMITS = {
  /** Map side in metres = nav cells per side. Fixed for every map (TECH_PLAN §4). */
  size: 256,
  /**
   * Largest canonical JSON size of one map document, bytes. Set below the Durable Object storage
   * value limit (128 KiB), because a workshop map is kept in the match config (DECISIONS ME-M3).
   */
  maxDocumentBytes: 120_000,
  /** Workshop: publishes per user per 24 h. */
  publishesPerDay: 10,
  /** Workshop: maps per list page. */
  listPageSize: 50,
  minTitleLength: 3,
  maxTitleLength: 40,
  maxDescriptionLength: 500,
  /** Editor brush: height change per click, metres, and the brush radius, metres. */
  brushHeightStep: 0.5,
  brushRadius: 4,
} as const;

/** Vision (TECH_PLAN §5.10). */
export const FOG = {
  cellSize: 2,
  updateTicks: 4,
  att: {
    unit: 18,
    heroAi: 22,
    siege: 14,
    onHill: 45,
    hillHeight: 6,
    /** A trap in ATT vision is revealed by an ATT unit / Thief this close (m). */
    trapRevealUnit: 4,
    trapRevealThief: 8,
  },
  def: { tower: 32, structure: 10, guard: 16, hero: 22 },
} as const;

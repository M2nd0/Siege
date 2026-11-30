/** The client's dev debug handle (`apps/client/src/game/GameClient.ts`), as e2e uses it. */
interface Window {
  __siege?: {
    state: {
      snapshots: number;
      hud: {
        tick: number;
        phase: string;
        side: 'ATT' | 'DEF';
        me: 0 | 1;
        score: [number, number];
        gold: number;
        waves: { id: number; unitIds: number[] }[];
      } | null;
      latest: Map<number, { id: number; type: string; side: string; x: number; z: number }>;
      roundEnd: { round: number; winner: 0 | 1; reason: string } | null;
      roundLog: { round: number; winner: 0 | 1; reason: string }[];
      stagingUnits(): { id: number }[];
      interp: {
        sample(now: number): { e: { id: number; kind: string }; x: number; z: number }[];
      };
    };
    entityCount(): number;
    sampleColors(): number;
    setCam(c: { x?: number; z?: number; height?: number; yaw?: number }): void;
    toScreen(x: number, y: number, z: number): { x: number; y: number } | null;
    shotReady: boolean;
  };
}

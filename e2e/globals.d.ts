/** The client's dev debug handle (`apps/client/src/game/GameClient.ts`), as e2e uses it. */
interface Window {
  __siege?: {
    state: {
      snapshots: number;
      hud: { tick: number; phase: string } | null;
      interp: {
        sample(now: number): { e: { id: number; kind: string }; x: number; z: number }[];
      };
    };
    entityCount(): number;
    sampleColors(): number;
    shotReady: boolean;
  };
}

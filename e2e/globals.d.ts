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
        income: number;
        waves: { id: number; unitIds: number[] }[];
        ownHero: {
          id: number;
          alive: boolean;
          heroMode: boolean;
          exitIn: number;
          toggleIn: number;
        } | null;
      } | null;
      latest: Map<
        number,
        { id: number; kind: string; type: string; side: string; x: number; z: number }
      >;
      ownHero(): { x: number; z: number } | null;
      roundEnd: { round: number; winner: 0 | 1; reason: string } | null;
      roundLog: { round: number; winner: 0 | 1; reason: string }[];
      stagingUnits(): { id: number }[];
      interp: {
        sample(now: number): { e: { id: number; kind: string }; x: number; z: number }[];
      };
    };
    commander(): {
      cmd(c: unknown): Promise<{ ok: boolean }>;
      selection: Set<number>;
      groups: Map<number, number[]>;
      toasts: { text: string }[];
      mode: { k: string };
      preset: string;
      cursor: string;
      lineDrag: unknown;
      formationGhost(): { slots: { role: string }[] } | null;
    } | null;
    hero(): {
      blend: number;
      active: boolean;
      lastWheel: { option: string; ok: boolean; reason?: string } | null;
      position(): { x: number; y: number; z: number } | null;
      chooseWheel(option: string): Promise<{ ok: boolean }>;
    } | null;
    entityCount(): number;
    battle(): Record<string, number>;
    audio(): {
      stats: Record<'played' | 'created' | 'released' | 'voices', number>;
      log: string[];
    };
    looks(): [
      { team?: number; skin?: Record<string, number>; wall?: number },
      { team?: number; skin?: Record<string, number>; wall?: number },
    ];
    sampleColors(): number;
    setCam(c: { x?: number; z?: number; height?: number; yaw?: number }): void;
    toScreen(x: number, y: number, z: number): { x: number; y: number } | null;
    feedback: () => {
      markers: { kind: string; grey: boolean; reason: string }[];
      lineSegs: number;
      bars: number;
    };
    shotReady: boolean;
  };
}

interface Window {
  __bench?: Record<string, unknown>;
}

interface Window {
  __siegeTest?: {
    tutorial: {
      stepId(): string | null;
      index(): number;
      finished(): boolean;
      waiting(): boolean;
      dismiss(): void;
      skip(): void;
      winRound(): void;
      reward(): { xp: number; guest: boolean; offline: boolean } | null;
    };
    send(c: unknown): Promise<{ ok: boolean }>;
  };
}

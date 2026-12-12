import { createContext, useContext, useSyncExternalStore } from 'react';
import type { GameClient } from '../game/GameClient';

export const GameCtx = createContext<GameClient | null>(null);

/** The game client; re-renders the caller on every UI refresh. */
export function useGame(): GameClient {
  const g = useContext(GameCtx);
  if (!g) throw new Error('GameCtx missing');
  useSyncExternalStore(g.ui.subscribe, g.ui.get);
  return g;
}

import { useEffect, useRef, useState } from 'react';
import { GameClient } from '../game/GameClient';
import { LocalSimSource } from '../local/LocalSimSource';
import { parseLocalParams } from '../local/params';
import { GameCtx } from '../ui/context';
import { Hud } from '../ui/Hud';
import { UnitDebug } from '../ui/UnitDebug';
import { simulatesOpponent } from '../ui/ErrorScreens';

/** Local match against the bot (`?dev=local`, TECH_PLAN §11.2) with the commander HUD. */
export function GameView() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [client, setClient] = useState<GameClient | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const params = parseLocalParams(window.location.search);
    const c = new GameClient(host, new LocalSimSource(params), {
      shot: params.shot,
      tutorial: params.tutorial,
      simulateOpponentAway: simulatesOpponent(window.location.search),
    });
    setClient(c);
    void c.start().then(() => c.ui.bump());
    return () => {
      c.close();
      setClient(null);
    };
  }, []);

  return (
    <>
      <div ref={hostRef} className="scene-canvas" data-testid="game" />
      {client && !client.shot && (
        <GameCtx.Provider value={client}>
          <Hud />
          <UnitDebug />
        </GameCtx.Provider>
      )}
    </>
  );
}

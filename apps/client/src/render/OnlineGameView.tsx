import { useEffect, useRef, useState } from 'react';
import { GameClient } from '../game/GameClient';
import { NetworkSource } from '../net/NetworkSource';
import { guestId } from '../net/api';
import { authToken } from '../auth/supabase';
import { GameCtx } from '../ui/context';
import { Hud } from '../ui/Hud';

/** Online match (`?match=<id>` bot match, `?room=<code>` private room) over `NetworkSource`. */
export function OnlineGameView({
  matchId,
  roomCode,
}: {
  matchId: string;
  roomCode: string | null;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [client, setClient] = useState<GameClient | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let c: GameClient | null = null;
    let cancelled = false;
    void authToken().then((token) => {
      if (cancelled) return;
      const source = new NetworkSource({ matchId, guestId: guestId(), token });
      c = new GameClient(host, source, { roomCode });
      setClient(c);
      // A failed connect is shown by the net overlay (status 'error'); nothing else to do.
      void c.start().then(
        () => c?.ui.bump(),
        () => c?.ui.bump(),
      );
    });
    return () => {
      cancelled = true;
      c?.close();
      setClient(null);
    };
  }, [matchId, roomCode]);

  return (
    <>
      <div ref={hostRef} className="scene-canvas" data-testid="game" />
      {client && (
        <GameCtx.Provider value={client}>
          <Hud />
        </GameCtx.Provider>
      )}
    </>
  );
}

import { useEffect, useRef, useState } from 'react';
import { GameClient } from '../game/GameClient';
import type { HudInfo } from '../game/MatchState';
import { LocalSimSource } from '../local/LocalSimSource';
import { parseLocalParams } from '../local/params';

const fmt = (s: number): string => {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/** Local match against the bot (`?dev=local`, TECH_PLAN §11.2). P7 replaces the status bar. */
export function GameView() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [hud, setHud] = useState<HudInfo | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const params = parseLocalParams(window.location.search);
    const client = new GameClient(host, new LocalSimSource(params), {
      shot: params.shot,
      onHud: setHud,
    });
    void client.start();
    return () => client.close();
  }, []);

  return (
    <>
      <div ref={hostRef} className="scene-canvas" data-testid="game" />
      <div className="statusbar" data-testid="statusbar">
        {hud ? (
          <>
            <span data-testid="match-phase">{hud.phase}</span>
            <span>{fmt(hud.phaseTimeLeft)}</span>
            <span>Round {hud.round}</span>
            <span>
              {hud.score[0]} : {hud.score[1]}
            </span>
            <span data-testid="match-side">{hud.side === 'ATT' ? 'Attacker' : 'Defender'}</span>
            <span>{hud.gold} g</span>
          </>
        ) : (
          <span data-testid="match-connecting">Connecting…</span>
        )}
      </div>
    </>
  );
}

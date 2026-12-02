import { GATE_MESSAGE, useDesktopGate } from './desktopGate';
import { SceneView } from '../render/SceneView';
import { GameView } from '../render/GameView';
import { OnlineGameView } from '../render/OnlineGameView';
import { BenchView } from '../render/BenchView';
import { GalleryView } from '../render/GalleryView';
import { MainMenu } from '../ui/MainMenu';
import { isLocalDev } from '../local/params';
import { normalizeRoomCode } from '@siege/shared';

export function App() {
  const desktopOk = useDesktopGate();

  if (!desktopOk) {
    return (
      <div className="gate" data-testid="desktop-gate">
        {GATE_MESSAGE}
      </div>
    );
  }

  const search = window.location.search;
  if (isLocalDev(search)) return <GameView />;
  const q = new URLSearchParams(search);
  if (q.get('bench') === '1') return <BenchView />;
  if (q.get('dev') === 'gallery') return <GalleryView />;
  const room = normalizeRoomCode(q.get('room') ?? '');
  const match = q.get('match');
  if (room) return <OnlineGameView matchId={room} roomCode={room} />;
  if (match) return <OnlineGameView matchId={match} roomCode={null} />;

  return (
    <>
      <SceneView />
      <div className="overlay" data-testid="main-menu">
        <h1 className="title">SIEGE</h1>
        <div className="subtitle">Castle siege · 1v1</div>
        <MainMenu />
      </div>
    </>
  );
}

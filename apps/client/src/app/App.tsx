import { GATE_MESSAGE, useDesktopGate } from './desktopGate';
import { SceneView } from '../render/SceneView';
import { GameView } from '../render/GameView';
import { OnlineGameView } from '../render/OnlineGameView';
import { BenchView } from '../render/BenchView';
import { GalleryView } from '../render/GalleryView';
import { MainMenu } from '../ui/MainMenu';
import { FpsCounter } from '../ui/FpsCounter';
import { ErrorModal, simulatedKind, simulatesOpponent } from '../ui/ErrorScreens';
import { isLocalDev } from '../local/params';
import { normalizeRoomCode } from '@siege/shared';

export function App() {
  return (
    <>
      <AppScreens />
      <FpsCounter />
    </>
  );
}

function AppScreens() {
  const desktopOk = useDesktopGate();

  if (!desktopOk) {
    return (
      <div className="app-gate" data-testid="desktop-gate">
        {GATE_MESSAGE}
      </div>
    );
  }

  const search = window.location.search;
  const q = new URLSearchParams(search);
  if (isLocalDev(search) || q.get('tutorial') === '1' || simulatesOpponent(search))
    return <GameView />;
  if (q.get('bench') === '1') return <BenchView />;
  if (q.get('dev') === 'gallery') return <GalleryView />;
  const room = normalizeRoomCode(q.get('room') ?? '');
  const match = q.get('match');
  if (room) return <OnlineGameView matchId={room} roomCode={room} />;
  if (match) return <OnlineGameView matchId={match} roomCode={null} />;

  const simulated = simulatedKind(search);
  return (
    <>
      <SceneView />
      <div className="app-overlay" data-testid="main-menu">
        <h1 className="app-title">SIEGE</h1>
        <div className="app-subtitle">Castle siege · 1v1</div>
        <MainMenu />
      </div>
      {simulated && (
        <div className="hud">
          <ErrorModal kind={simulated} />
        </div>
      )}
    </>
  );
}

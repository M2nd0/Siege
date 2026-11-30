import { GATE_MESSAGE, useDesktopGate } from './desktopGate';
import { SceneView } from '../render/SceneView';
import { GameView } from '../render/GameView';
import { isLocalDev } from '../local/params';

export function App() {
  const desktopOk = useDesktopGate();

  if (!desktopOk) {
    return (
      <div className="gate" data-testid="desktop-gate">
        {GATE_MESSAGE}
      </div>
    );
  }

  if (isLocalDev(window.location.search)) return <GameView />;

  return (
    <>
      <SceneView />
      <div className="overlay" data-testid="main-menu">
        <h1 className="title">SIEGE</h1>
        <div className="subtitle">Castle siege · 1v1</div>
      </div>
    </>
  );
}

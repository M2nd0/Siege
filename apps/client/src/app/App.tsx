import { GATE_MESSAGE, useDesktopGate } from './desktopGate';
import { SceneView } from '../render/SceneView';

export function App() {
  const desktopOk = useDesktopGate();

  if (!desktopOk) {
    return (
      <div className="gate" data-testid="desktop-gate">
        {GATE_MESSAGE}
      </div>
    );
  }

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

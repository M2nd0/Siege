import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { installAudioUnlock } from './audio/AudioManager';
import { initPhysics } from './fx/physics';

// Rapier's WASM loads while the menu is shown, so the match start has no hitch (P13-1).
installAudioUnlock();
void initPhysics().catch(() => undefined);

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root element missing');

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

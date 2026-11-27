import { useEffect, useRef } from 'react';
import { createCubeScene } from './cubeScene';

/** Mounts the Three.js canvas behind the React overlay. */
export function SceneView() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const scene = createCubeScene(host);
    return () => scene.dispose();
  }, []);

  return <div ref={hostRef} className="scene-canvas" data-testid="scene" />;
}

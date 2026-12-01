import { useEffect, useRef } from 'react';
import { startGallery } from './gallery';

/** `?dev=gallery`: turntable grid of every generated / pack / Meshy model (TECH_PLAN §14.3). */
export function GalleryView() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const h = startGallery(c, window.location.search);
    return () => h.dispose();
  }, []);
  return (
    <canvas
      ref={ref}
      data-testid="gallery"
      style={{ position: 'fixed', inset: 0, width: '100%', height: '100%' }}
    />
  );
}

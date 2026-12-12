import { useEffect, useRef, useState } from 'react';
import { percentile } from '../render/benchStats';
import { getShowFps } from '../settings/prefs';

/** Frames kept for the p95 (about 2 s at 60 fps) and the label refresh interval (ms). */
const WINDOW = 120;
const REFRESH_MS = 500;

/** Optional FPS / p95 frame-time overlay (Settings → "Show FPS counter"). Costs nothing when off. */
export function FpsCounter() {
  const [on, setOn] = useState(getShowFps);
  const [text, setText] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sync = (): void => setOn(getShowFps());
    window.addEventListener('siege-prefs', sync);
    return () => window.removeEventListener('siege-prefs', sync);
  }, []);

  useEffect(() => {
    if (!on) return;
    const times: number[] = [];
    let last = performance.now();
    let shown = last;
    let raf = 0;
    const frame = (now: number): void => {
      times.push(now - last);
      last = now;
      if (times.length > WINDOW) times.shift();
      if (now - shown >= REFRESH_MS) {
        shown = now;
        const avg = times.reduce((a, b) => a + b, 0) / times.length;
        const p95 = percentile(
          [...times].sort((a, b) => a - b),
          0.95,
        );
        setText(`${(1000 / Math.max(0.01, avg)).toFixed(0)} fps · p95 ${p95.toFixed(1)} ms`);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [on]);

  if (!on) return null;
  return (
    <div ref={ref} className="app-fps" data-testid="fps-counter">
      {text || '… fps'}
    </div>
  );
}

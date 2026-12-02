import { useEffect, useRef } from 'react';
import { startBench } from './bench';

/** `?bench=1`: the performance benchmark scene (TECH_PLAN §11.3). */
export function BenchView() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    let h: { dispose(): void } | null = null;
    let closed = false;
    void startBench(host, window.location.search, () => closed).then((x) => {
      if (!x) return;
      if (closed) x.dispose();
      else h = x;
    });
    return () => {
      closed = true;
      h?.dispose();
    };
  }, []);
  return <div ref={ref} data-testid="bench" style={{ position: 'fixed', inset: 0 }} />;
}

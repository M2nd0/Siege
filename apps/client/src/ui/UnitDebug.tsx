import { useEffect, useRef, useState } from 'react';
import type { UnitDebugFrame, UnitDebugInfo } from '@siege/sim';
import { useGame } from './context';

const CELL_RADIUS = 28;
const STATE_COLOR: Record<UnitDebugInfo['state'], string> = {
  idle: '#9aa0a6',
  moving: '#6fd16f',
  waitingPath: '#e8c24a',
  engaging: '#e8873a',
  attacking: '#e04a3a',
  blocked: '#d04ad0',
};

/**
 * Unit debug overlay (UNIT_CONTROL v1.2 D1): `F3` or `?debug=units`. Reads the real sim state
 * from the local worker, so it exists only in local / bot / practice matches: the network
 * source (ranked, online private rooms) offers no debug feed and the component renders nothing.
 */
export function UnitDebug() {
  const game = useGame();
  const src = game.debugSource();
  const [on, setOn] = useState(
    () => new URLSearchParams(window.location.search).get('debug') === 'units',
  );
  const frameRef = useRef<UnitDebugFrame | null>(null);
  const navRef = useRef<{ blocked: Uint8Array; size: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [text, setText] = useState<{
    head: string;
    rows: string[];
    blocked: UnitDebugFrame['blocked'];
  }>({
    head: '',
    rows: [],
    blocked: [],
  });

  useEffect(() => {
    const key = (ev: KeyboardEvent): void => {
      if (ev.key === 'F3') {
        ev.preventDefault();
        setOn((v) => !v);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  useEffect(() => {
    if (!src) return;
    src.control(on ? 'debugOn' : 'debugOff');
    if (!on) return;
    const offNav = src.onDebugNav((n) => {
      const mask = new Uint8Array(n.size * n.size);
      for (let i = 0; i < n.rle.length; i += 2) mask.fill(1, n.rle[i]!, n.rle[i]! + n.rle[i + 1]!);
      navRef.current = { blocked: mask, size: n.size };
    });
    const offFrame = src.onDebug((f) => {
      frameRef.current = f;
      draw();
      if (f.tick % 6 === 0) refreshText(f);
    });
    const refreshText = (f: UnitDebugFrame): void => {
      const sel = selectedIds();
      const rows = f.units
        .filter((u) => sel.has(u.id))
        .slice(0, 12)
        .map(
          (u) =>
            `#${u.id} ${u.state.padEnd(11)} ${u.order.padEnd(5)} tgt ${u.target || '-'} v ${u.speed.toFixed(1)}${u.approx ? ' approx' : ''}`,
        );
      setText({
        head: `tick ${f.tick} · nav v${f.navVersion} · fields ${f.fieldsCached} · budget ${f.budgetUsed}/${f.budget} · repath ${f.repathLatencyTicks}t · max path wait ${f.maxPathWaitTicks}t`,
        rows,
        blocked: f.blocked.slice().reverse(),
      });
    };
    const selectedIds = (): Set<number> => new Set(game.commander?.selection ?? []);
    const draw = (): void => {
      const cv = canvas.current;
      const f = frameRef.current;
      if (!cv || !f) return;
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }
      const g = cv.getContext('2d');
      if (!g) return;
      g.clearRect(0, 0, w, h);
      const cam = game.camera();
      const nav = navRef.current;
      if (nav) {
        g.fillStyle = 'rgba(220,40,40,0.35)';
        for (
          let z = Math.max(0, Math.floor(cam.z - CELL_RADIUS));
          z < Math.min(nav.size, cam.z + CELL_RADIUS);
          z++
        ) {
          for (
            let x = Math.max(0, Math.floor(cam.x - CELL_RADIUS));
            x < Math.min(nav.size, cam.x + CELL_RADIUS);
            x++
          ) {
            if (!nav.blocked[z * nav.size + x]) continue;
            const p = game.project(x + 0.5, 0.2, z + 0.5);
            if (p) g.fillRect(p.x - 3, p.y - 3, 6, 6);
          }
        }
      }
      const sel = selectedIds();
      for (const u of f.units) {
        const p = game.project(u.x, 0.5, u.z);
        if (!p) continue;
        g.fillStyle = STATE_COLOR[u.state];
        g.fillRect(p.x - 2, p.y - 2, 4, 4);
        if (!sel.has(u.id)) continue;
        g.strokeStyle = STATE_COLOR[u.state];
        g.fillStyle = STATE_COLOR[u.state];
        g.font = '10px monospace';
        g.fillText(`${u.id} ${u.state}`, p.x + 5, p.y - 5);
        if (u.speed > 0.05) {
          const q = game.project(u.x + u.dirX * 2, 0.5, u.z + u.dirZ * 2);
          if (q) {
            g.beginPath();
            g.moveTo(p.x, p.y);
            g.lineTo(q.x, q.y);
            g.stroke();
          }
        }
        if (u.hasGoal) {
          const q = game.project(u.goalX, 0.2, u.goalZ);
          if (q) {
            g.beginPath();
            g.moveTo(q.x - 4, q.y);
            g.lineTo(q.x + 4, q.y);
            g.moveTo(q.x, q.y - 4);
            g.lineTo(q.x, q.y + 4);
            g.stroke();
          }
        }
        if (u.target) {
          const t = f.units.find((o) => o.id === u.target);
          const q = t ? game.project(t.x, 0.5, t.z) : null;
          if (q) {
            g.beginPath();
            g.arc(q.x, q.y, 5, 0, Math.PI * 2);
            g.stroke();
          }
        }
      }
    };
    return () => {
      offNav();
      offFrame();
    };
  }, [src, on, game]);

  if (!src || !on) return null;
  return (
    <>
      <canvas ref={canvas} className="udbg-canvas" data-testid="unit-debug-canvas" />
      <div className="udbg-panel" data-testid="unit-debug">
        <div>{text.head || 'waiting for sim state…'}</div>
        {text.rows.map((r) => (
          <div key={r}>{r}</div>
        ))}
        <div className="udbg-sub">blocked / stuck events (click: jump)</div>
        {text.blocked.slice(0, 20).map((b) => (
          <button
            key={`${b.tick}-${b.id}`}
            type="button"
            className="udbg-ev"
            onClick={() => game.focus(b.x, b.z)}
          >
            t{b.tick} #{b.id} ({b.x.toFixed(0)}, {b.z.toFixed(0)})
          </button>
        ))}
      </div>
    </>
  );
}

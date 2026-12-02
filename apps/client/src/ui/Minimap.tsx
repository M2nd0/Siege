import { useEffect, useRef } from 'react';
import { CLIENT, ROUTE_IDS, UI } from '@siege/shared';
import type { GameClient } from '../game/GameClient';
import { useGame } from './context';

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

function draw(
  ctx: CanvasRenderingContext2D,
  g: GameClient,
  fogImg: ImageData,
  tmp: HTMLCanvasElement,
): void {
  const map = g.map;
  const st = g.state;
  if (!map) return;
  const S = UI.minimapPx;
  const k = S / map.size;
  // Fog: never seen dark, explored dim, visible bright.
  const dim = st.fogDim;
  if (dim > 0 && st.fog.length === dim * dim) {
    const d = fogImg.data;
    for (let i = 0; i < dim * dim; i++) {
      const v = st.fog[i] ? 1 : st.explored[i] ? 0.5 : 0.12;
      d[i * 4] = 70 * v;
      d[i * 4 + 1] = 92 * v;
      d[i * 4 + 2] = 60 * v;
      d[i * 4 + 3] = 255;
    }
    tmp.width = dim;
    tmp.height = dim;
    tmp.getContext('2d')!.putImageData(fogImg, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(tmp, 0, 0, S, S);
  } else {
    ctx.fillStyle = '#1b2118';
    ctx.fillRect(0, 0, S, S);
  }
  // Routes.
  ctx.lineWidth = 1.5;
  for (const id of ROUTE_IDS) {
    const line = map.def.routes[id];
    ctx.strokeStyle =
      g.commander?.attRoute === id && st.side === 'ATT' ? '#ffd36b' : 'rgba(220,200,150,0.45)';
    ctx.beginPath();
    line.forEach((p, i) => (i ? ctx.lineTo(p.x * k, p.z * k) : ctx.moveTo(p.x * k, p.z * k)));
    ctx.stroke();
  }
  // Entities.
  for (const e of st.latest.values()) {
    const own = e.side === st.side;
    if (e.kind === 'Structure') {
      ctx.fillStyle = own ? 'rgba(140,170,230,0.9)' : 'rgba(230,120,110,0.9)';
      if (e.flags & 2) ctx.fillStyle = 'rgba(120,110,100,0.7)';
      const s = e.type === 'core' ? 5 : 2.5;
      ctx.fillRect(e.x * k - s / 2, e.z * k - s / 2, s, s);
    } else if (e.kind === 'Unit' || e.kind === 'Hero') {
      ctx.fillStyle = hex(own ? CLIENT.ownColor : CLIENT.enemyColor);
      const s = e.kind === 'Hero' ? 4 : 2;
      ctx.fillRect(e.x * k - s / 2, e.z * k - s / 2, s, s);
    }
  }
  // Wave banners (DEF).
  ctx.fillStyle = '#ff5040';
  for (const b of st.hud?.banners ?? []) {
    ctx.beginPath();
    ctx.moveTo(b.x * k, b.z * k - 6);
    ctx.lineTo(b.x * k + 5, b.z * k + 3);
    ctx.lineTo(b.x * k - 5, b.z * k + 3);
    ctx.fill();
  }
  // Camera target.
  const c = g.camera();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  ctx.strokeRect(c.x * k - 8, c.z * k - 6, 16, 12);
}

/** Minimap (TECH_PLAN §11.4): fog, units, structures, routes, banners; click moves the camera. */
export function Minimap() {
  const g = useGame();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    let img: ImageData | null = null;
    const tmp = document.createElement('canvas');
    const id = setInterval(() => {
      const dim = g.state.fogDim || 1;
      if (!img || img.width !== dim) img = ctx.createImageData(dim, dim);
      draw(ctx, g, img, tmp);
    }, 1000 / UI.minimapHz);
    return () => clearInterval(id);
  }, [g]);
  const go = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    if (!g.map || (ev.buttons & 1) === 0) return;
    const r = ev.currentTarget.getBoundingClientRect();
    const k = g.map.size / r.width;
    g.focus((ev.clientX - r.left) * k, (ev.clientY - r.top) * k);
  };
  return (
    <canvas
      ref={ref}
      className="hud-minimap"
      data-testid="minimap"
      width={UI.minimapPx}
      height={UI.minimapPx}
      onMouseDown={go}
      onMouseMove={go}
    />
  );
}

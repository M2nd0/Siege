import { useEffect, useRef, type PointerEvent } from 'react';
import {
  CellFlag,
  MAP_LIMITS,
  type BuiltMap,
  type MapDocument,
  type RouteId,
  type TerrainTool,
} from '@siege/shared';

/** Canvas pixels per metre. */
export const EDITOR_SCALE = 3;

/** Data colours of the map preview (not UI chrome). */
const ROUTE_COLOR: Record<RouteId, string> = { R1: '#e6c35c', R2: '#e0784a', R3: '#8fb4ff' };

export type CanvasTool = TerrainTool | 'raise' | 'lower' | 'view';

interface Props {
  doc: MapDocument;
  built: BuiltMap | null;
  tool: CanvasTool;
  onStrokeStart(): void;
  /** Called with map coordinates (metres) while painting. */
  onPaint(x: number, z: number, tool: CanvasTool): void;
  onStrokeEnd(): void;
}

function baseColor(built: BuiltMap, c: number): [number, number, number] {
  const f = built.cellFlags[c]!;
  if (f & CellFlag.MOAT) return [42, 84, 120];
  if (f & CellFlag.BRIDGE) return [126, 92, 52];
  if (f & CellFlag.STATIC_BLOCKED) return [70, 66, 62];
  if (f & CellFlag.FOREST) return [36, 70, 42];
  return [88, 98, 66];
}

export function EditorCanvas({ doc, built, tool, onStrokeStart, onPaint, onStrokeEnd }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const painting = useRef(false);
  const last = useRef<{ x: number; z: number } | null>(null);
  const N = MAP_LIMITS.size;

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const img = ctx.createImageData(N, N);
    if (built) {
      const V = N + 1;
      for (let z = 0; z < N; z++) {
        for (let x = 0; x < N; x++) {
          const c = z * N + x;
          const [r, g, b] = baseColor(built, c);
          const h = built.heights[z * V + x]!;
          const shade = Math.max(0.6, Math.min(1.4, 1 + h * 0.03));
          const p = c * 4;
          img.data[p] = Math.min(255, r * shade);
          img.data[p + 1] = Math.min(255, g * shade);
          img.data[p + 2] = Math.min(255, b * shade);
          img.data[p + 3] = 255;
        }
      }
    }
    const off = document.createElement('canvas');
    off.width = N;
    off.height = N;
    off.getContext('2d')!.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);

    const s = EDITOR_SCALE;
    const rect = (r: { x0: number; z0: number; x1: number; z1: number }, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x0 * s, r.z0 * s, (r.x1 - r.x0) * s, (r.z1 - r.z0) * s);
    };
    if (built) {
      for (const st of built.structures) {
        ctx.fillStyle = st.type === 'core' ? '#d04848' : '#b6a88a';
        for (const c of st.cells) {
          ctx.fillRect((c % N) * s, Math.floor(c / N) * s, s, s);
        }
      }
    }
    rect(doc.def.outerWall.rect, '#c8bfa0');
    rect(doc.def.innerWall.rect, '#a89f88');
    rect(doc.def.deployZone, '#9ad17a');
    for (const id of ['R1', 'R2', 'R3'] as const) {
      const pts = doc.def.routes[id] ?? [];
      if (pts.length < 2) continue;
      ctx.strokeStyle = ROUTE_COLOR[id];
      ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach((p, i) =>
        i === 0 ? ctx.moveTo(p.x * s, p.z * s) : ctx.lineTo(p.x * s, p.z * s),
      );
      ctx.stroke();
    }
    const dot = (x: number, z: number, color: string, r = 4) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x * s, z * s, r, 0, Math.PI * 2);
      ctx.fill();
    };
    for (const p of doc.def.tunnelExits) dot(p.x, p.z, '#d070d0', 2.5);
    dot(doc.def.attackerSpawn.x, doc.def.attackerSpawn.z, '#4ccf6a');
    dot(doc.def.defenderSpawn.x, doc.def.defenderSpawn.z, '#4a9cff');
    ctx.strokeStyle = '#f0e0a0';
    ctx.beginPath();
    ctx.arc(
      doc.def.core.center.x * s,
      doc.def.core.center.z * s,
      doc.def.core.radius * s,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
  }, [doc, built, N]);

  const toMap = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * N, z: ((e.clientY - r.top) / r.height) * N };
  };

  return (
    <canvas
      ref={ref}
      className="editor-canvas"
      width={N * EDITOR_SCALE}
      height={N * EDITOR_SCALE}
      data-testid="editor-canvas"
      onPointerDown={(e) => {
        if (e.button !== 0 || tool === 'view') return;
        e.currentTarget.setPointerCapture(e.pointerId);
        painting.current = true;
        onStrokeStart();
        const p = toMap(e);
        last.current = p;
        onPaint(p.x, p.z, tool);
      }}
      onPointerMove={(e) => {
        if (!painting.current || tool === 'view') return;
        const p = toMap(e);
        const prev = last.current ?? p;
        // Sculpting is rate-limited to one brush step per metre; painting follows the pointer.
        const moved = Math.hypot(p.x - prev.x, p.z - prev.z);
        if (tool === 'raise' || tool === 'lower') {
          if (moved < 1) return;
        }
        last.current = p;
        onPaint(p.x, p.z, tool);
      }}
      onPointerUp={() => {
        if (!painting.current) return;
        painting.current = false;
        last.current = null;
        onStrokeEnd();
      }}
    />
  );
}

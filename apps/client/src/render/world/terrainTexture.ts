/**
 * Procedural detail texture for the terrain (P12-5): tiling multi-octave value noise with fine
 * grass strokes. It multiplies the vertex-colour splat, so its mean is kept near 0.9 and the
 * ground tones stay as authored. No file needed; the budget for textures stays untouched.
 */
import { CanvasTexture, RepeatWrapping, SRGBColorSpace, LinearMipmapLinearFilter } from 'three';
import { createRng } from '@siege/shared';

const SIZE = 256;

function makeNoise(seed: number, cells: number): (x: number, y: number) => number {
  const rng = createRng(seed);
  const grid = new Float32Array(cells * cells);
  for (let i = 0; i < grid.length; i++) grid[i] = rng.next();
  const at = (x: number, y: number): number =>
    grid[(((y % cells) + cells) % cells) * cells + (((x % cells) + cells) % cells)]!;
  return (u, v) => {
    const x = u * cells;
    const y = v * cells;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
    return a + (b - a) * sy;
  };
}

/** World metres covered by one texture repeat. */
export const TERRAIN_TILE = 10;

export function buildTerrainTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  const img = g.createImageData(SIZE, SIZE);
  const n1 = makeNoise(11, 4);
  const n2 = makeNoise(23, 8);
  const n3 = makeNoise(37, 16);
  const n4 = makeNoise(51, 64);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const t = n1(u, v) * 0.4 + n2(u, v) * 0.3 + n3(u, v) * 0.2 + n4(u, v) * 0.1;
      const k = 0.72 + t * 0.4;
      const i = (y * SIZE + x) * 4;
      // Slightly warm in the bright patches, cool in the dark ones.
      img.data[i] = Math.min(255, 255 * k * (0.98 + t * 0.04));
      img.data[i + 1] = Math.min(255, 255 * k);
      img.data[i + 2] = Math.min(255, 255 * k * (1.02 - t * 0.06));
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  // Grass strokes.
  const rng = createRng(77);
  for (let i = 0; i < 1400; i++) {
    const x = rng.next() * SIZE;
    const y = rng.next() * SIZE;
    const l = 2 + rng.next() * 4;
    const a = -Math.PI / 2 + (rng.next() - 0.5) * 0.9;
    g.strokeStyle = rng.next() < 0.5 ? 'rgba(255,255,255,0.18)' : 'rgba(40,40,30,0.16)';
    g.lineWidth = 0.8;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  const tex = new CanvasTexture(c);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 1;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * First-start graphics probe (menu): for `GFX_PROBE.durationMs` a hidden canvas renders a small
 * synthetic scene (many lit meshes, no shadows) and the frame intervals are recorded. The median
 * picks the preset (`evaluateProbe`); it is stored once and the player can override it in Settings.
 */
import {
  BoxGeometry,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import { GFX_PROBE } from '@siege/shared';
import { evaluateProbe, shouldProbe, storeProbeResult, type GfxProbeResult } from './gfx';

/** Runs the probe if needed; resolves with the stored result or null (skipped / aborted). */
export function runGfxProbe(): { done: Promise<GfxProbeResult | null>; cancel(): void } {
  let cancelled = false;
  let cancel = (): void => {
    cancelled = true;
  };
  const done = new Promise<GfxProbeResult | null>((resolve) => {
    if (!shouldProbe()) return resolve(null);
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    } catch {
      return resolve(null);
    }
    renderer.setPixelRatio(1);
    renderer.setSize(GFX_PROBE.width, GFX_PROBE.height, false);
    const el = renderer.domElement;
    el.style.cssText =
      'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none';
    document.body.appendChild(el);
    const scene = new Scene();
    scene.add(new HemisphereLight(0xb4c6e4, 0x4a3c2c, 1.5), new DirectionalLight(0xffd2a8, 2));
    const geo = new BoxGeometry(1, 1, 1, 4, 4, 4);
    const mats = [0x884433, 0x446688, 0x668844, 0x886644].map(
      (color) => new MeshStandardMaterial({ color, roughness: 0.7 }),
    );
    const meshes: Mesh[] = [];
    for (let i = 0; i < GFX_PROBE.meshes; i++) {
      const m = new Mesh(geo, mats[i % mats.length]);
      m.position.set((i % 16) * 1.6 - 12, Math.floor(i / 16) * 1.6 - 8, -22 - (i % 5));
      scene.add(m);
      meshes.push(m);
    }
    const camera = new PerspectiveCamera(60, GFX_PROBE.width / GFX_PROBE.height, 0.5, 100);
    const times: number[] = [];
    let last = performance.now();
    const t0 = last;
    let raf = 0;
    const finish = (r: GfxProbeResult | null): void => {
      cancelAnimationFrame(raf);
      geo.dispose();
      for (const m of mats) m.dispose();
      renderer.dispose();
      el.remove();
      resolve(r);
    };
    cancel = (): void => {
      cancelled = true;
      finish(null);
    };
    const frame = (): void => {
      const now = performance.now();
      if (document.hidden) {
        // A background tab says nothing about the GPU: start over when it is visible again.
        times.length = 0;
        last = now;
        raf = requestAnimationFrame(frame);
        return;
      }
      times.push(now - last);
      last = now;
      for (const m of meshes) m.rotation.y += 0.02;
      renderer.render(scene, camera);
      if (now - t0 >= GFX_PROBE.durationMs && times.length > GFX_PROBE.warmupFrames) {
        const r = evaluateProbe(times);
        if (r) storeProbeResult(r);
        finish(r);
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  });
  return {
    done,
    cancel: () => {
      if (!cancelled) cancel();
    },
  };
}

/** Node-side GLB export through three's GLTFExporter (needs a FileReader / Blob shim). */
import { Blob as NodeBlob } from 'node:buffer';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { AnimationClip, Object3D } from 'three';

interface ShimReader {
  result: ArrayBuffer | string | null;
  onloadend: (() => void) | null;
  readAsArrayBuffer(b: NodeBlob): void;
  readAsDataURL(b: NodeBlob): void;
}

/** Installs the minimal FileReader GLTFExporter needs for binary output. */
function installShim(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  if (g.FileReader) return;
  g.Blob = NodeBlob;
  g.FileReader = class implements ShimReader {
    result: ArrayBuffer | string | null = null;
    onloadend: (() => void) | null = null;
    readAsArrayBuffer(b: NodeBlob): void {
      void b.arrayBuffer().then((buf) => {
        this.result = buf;
        this.onloadend?.();
      });
    }
    readAsDataURL(b: NodeBlob): void {
      void b.arrayBuffer().then((buf) => {
        this.result = `data:application/octet-stream;base64,${Buffer.from(buf).toString('base64')}`;
        this.onloadend?.();
      });
    }
  };
}

export async function exportGlb(root: Object3D, animations: AnimationClip[] = []): Promise<Buffer> {
  installShim();
  const ex = new GLTFExporter();
  const res = await ex.parseAsync(root, { binary: true, animations, onlyVisible: false });
  if (!(res instanceof ArrayBuffer)) throw new Error('GLB export returned JSON');
  return Buffer.from(res);
}

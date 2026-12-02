/**
 * Commander camera input (TECH_PLAN §11.4): WASD / arrow keys or the screen edge pan, the
 * wheel zooms, middle-mouse drag or Q/E rotate. Space / C / X are reported as camera jumps
 * (own hero, core, last attacked area).
 */
import { CAMERA } from '@siege/shared';
import { keyOf } from '../settings/keys';

export type CamJump = 'hero' | 'core' | 'lastAttacked';

export interface CamIntent {
  /** Pan in camera space, −1..1 per axis. */
  right: number;
  forward: number;
  /** Q/E rotation, −1..1. */
  rotate: number;
}

/** Pan direction of a key: the arrow keys are fixed, the letters follow the bindings (§11.7). */
function panOf(code: string): [number, number] | undefined {
  if (code === 'ArrowUp') return [0, 1];
  if (code === 'ArrowDown') return [0, -1];
  if (code === 'ArrowLeft') return [-1, 0];
  if (code === 'ArrowRight') return [1, 0];
  if (code === keyOf('panUp')) return [0, 1];
  if (code === keyOf('panDown')) return [0, -1];
  if (code === keyOf('panLeft')) return [-1, 0];
  if (code === keyOf('panRight')) return [1, 0];
  return undefined;
}

export class CommanderInput {
  private held = new Set<string>();
  private mouse: { x: number; y: number } | null = null;
  private dragX: number | null = null;
  /** Accumulated wheel notches and drag rotation since the last `consume`. */
  private wheel = 0;
  private dragYaw = 0;
  private jumps: CamJump[] = [];
  enabled = true;
  /** Keys that must not pan / jump right now (order keys, open menu). */
  blockKey: (code: string) => boolean = () => false;
  private readonly off: (() => void)[] = [];

  constructor(private readonly el: HTMLElement) {
    const on = <K extends keyof WindowEventMap>(
      target: Window | HTMLElement,
      type: K,
      fn: (ev: WindowEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ): void => {
      target.addEventListener(type, fn as EventListener, opts);
      this.off.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };
    on(window, 'keydown', (ev) => {
      if (isTyping(ev.target) || this.blockKey(ev.code)) return;
      this.held.add(ev.code);
      if (ev.repeat) return;
      if (ev.code === keyOf('camHero')) this.jumps.push('hero');
      else if (ev.code === keyOf('camCore')) this.jumps.push('core');
      else if (ev.code === keyOf('camLast')) this.jumps.push('lastAttacked');
      if (ev.code === keyOf('camHero') || ev.code.startsWith('Arrow')) ev.preventDefault();
    });
    on(window, 'keyup', (ev) => this.held.delete(ev.code));
    on(window, 'blur', () => this.held.clear());
    on(el, 'mousemove', (ev) => {
      this.mouse = { x: ev.clientX, y: ev.clientY };
      if (this.dragX !== null) {
        this.dragYaw += (ev.clientX - this.dragX) * CAMERA.dragRotatePerPx;
        this.dragX = ev.clientX;
      }
    });
    on(el, 'mouseleave', () => (this.mouse = null));
    on(el, 'mousedown', (ev) => {
      if (ev.button === 1) {
        this.dragX = ev.clientX;
        ev.preventDefault();
      }
    });
    on(window, 'mouseup', (ev) => {
      if (ev.button === 1) this.dragX = null;
    });
    on(
      el,
      'wheel',
      (ev) => {
        this.wheel += Math.sign(ev.deltaY);
        ev.preventDefault();
      },
      { passive: false },
    );
  }

  /** Current pan/rotate intent from held keys and the screen edge. */
  intent(): CamIntent {
    let right = 0;
    let forward = 0;
    for (const k of this.held) {
      const p = panOf(k);
      if (p) {
        right += p[0];
        forward += p[1];
      }
    }
    const m = this.mouse;
    if (m && this.dragX === null) {
      const w = this.el.clientWidth || window.innerWidth;
      const h = this.el.clientHeight || window.innerHeight;
      if (m.x <= CAMERA.edgePx) right -= 1;
      else if (m.x >= w - 1 - CAMERA.edgePx) right += 1;
      if (m.y <= CAMERA.edgePx) forward += 1;
      else if (m.y >= h - 1 - CAMERA.edgePx) forward -= 1;
    }
    let rotate = 0;
    if (this.held.has(keyOf('rotLeft'))) rotate -= 1;
    if (this.held.has(keyOf('rotRight'))) rotate += 1;
    const clamp1 = (v: number): number => Math.max(-1, Math.min(1, v));
    return { right: clamp1(right), forward: clamp1(forward), rotate };
  }

  /** Wheel notches, drag rotation (rad) and camera jumps since the last call. */
  consume(): { wheel: number; dragYaw: number; jumps: CamJump[] } {
    const out = { wheel: this.wheel, dragYaw: this.dragYaw, jumps: this.jumps };
    this.wheel = 0;
    this.dragYaw = 0;
    this.jumps = [];
    return out;
  }

  dispose(): void {
    for (const f of this.off) f();
  }
}

function isTyping(t: EventTarget | null): boolean {
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
}

/**
 * Commander camera input (TECH_PLAN §11.4): the screen edge pans, middle-mouse drag pans,
 * Alt + middle-mouse drag rotates (optionally inverted in Settings; the right mouse button gives orders), the wheel zooms. There is no
 * keyboard camera movement. Space / C / X are reported as camera jumps (own hero, core, last
 * attacked area).
 */
import { CAMERA } from '@siege/shared';
import { keyOf } from '../settings/keys';
import { getInvertRotate } from '../settings/prefs';
import { mouseRole, rotateDelta } from './mapping';

export type CamJump = 'hero' | 'core' | 'lastAttacked';

export interface CamIntent {
  /** Screen-edge pan in camera space, −1..1 per axis. */
  right: number;
  forward: number;
}

export class CommanderInput {
  private mouse: { x: number; y: number } | null = null;
  private drag: { role: 'pan' | 'rotate'; x: number; y: number } | null = null;
  /** Accumulated wheel notches, drag rotation and drag pan (px) since the last `consume`. */
  private wheel = 0;
  private dragYaw = 0;
  private panPx = { x: 0, y: 0 };
  private jumps: CamJump[] = [];
  enabled = true;
  /** Keys that must not jump the camera right now (open menu). */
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
      if (ev.repeat) return;
      if (ev.code === keyOf('camHero')) this.jumps.push('hero');
      else if (ev.code === keyOf('camCore')) this.jumps.push('core');
      else if (ev.code === keyOf('camLast')) this.jumps.push('lastAttacked');
      if (ev.code === keyOf('camHero')) ev.preventDefault();
    });
    on(window, 'blur', () => (this.drag = null));
    on(window, 'mousemove', (ev) => {
      this.mouse = { x: ev.clientX, y: ev.clientY };
      const d = this.drag;
      if (!d) return;
      const dx = ev.clientX - d.x;
      const dy = ev.clientY - d.y;
      if (d.role === 'rotate') this.dragYaw += rotateDelta(dx, getInvertRotate());
      else {
        this.panPx.x += dx;
        this.panPx.y += dy;
      }
      d.x = ev.clientX;
      d.y = ev.clientY;
    });
    on(el, 'mouseleave', () => (this.mouse = null));
    on(el, 'mousedown', (ev) => {
      const role = mouseRole(ev.button, ev.altKey);
      if (role !== 'pan' && role !== 'rotate') return;
      if (!this.enabled) return;
      this.drag = { role, x: ev.clientX, y: ev.clientY };
      ev.preventDefault();
    });
    // Middle-click autoscroll in some browsers.
    on(el, 'auxclick', (ev) => ev.preventDefault());
    on(window, 'mouseup', (ev) => {
      if (this.drag && ev.button === 1) this.drag = null;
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

  /** Current screen-edge pan intent (none while dragging). */
  intent(): CamIntent {
    let right = 0;
    let forward = 0;
    const m = this.mouse;
    if (m && this.drag === null) {
      const w = this.el.clientWidth || window.innerWidth;
      const h = this.el.clientHeight || window.innerHeight;
      if (m.x <= CAMERA.edgePx) right -= 1;
      else if (m.x >= w - 1 - CAMERA.edgePx) right += 1;
      if (m.y <= CAMERA.edgePx) forward += 1;
      else if (m.y >= h - 1 - CAMERA.edgePx) forward -= 1;
    }
    return { right, forward };
  }

  /** Wheel notches, drag rotation (rad), drag pan (px) and camera jumps since the last call. */
  consume(): { wheel: number; dragYaw: number; panPx: { x: number; y: number }; jumps: CamJump[] } {
    const out = { wheel: this.wheel, dragYaw: this.dragYaw, panPx: this.panPx, jumps: this.jumps };
    this.wheel = 0;
    this.dragYaw = 0;
    this.panPx = { x: 0, y: 0 };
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

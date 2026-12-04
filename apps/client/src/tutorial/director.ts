/**
 * TutorialDirector (TECH_PLAN §12.4): a scripted sequence of steps for the local tutorial match
 * (round 1 attack, round 2 defence). Pure state machine: it is fed what the player does and
 * decides when a step is complete; the host pauses/resumes the simulation through `onControl`.
 */
import type { Command } from '@siege/shared';

export type TutorialEvent =
  | { k: 'cmd'; cmd: Command; ok: boolean }
  | { k: 'cam' }
  | { k: 'cast'; key: string }
  | { k: 'roundEnd'; round: number; won: boolean };

export interface TutorialStep {
  id: string;
  round: 1 | 2;
  title: string;
  text: string;
  /** The simulation is paused with a "Continue" button while the panel is shown. */
  pause?: boolean;
  done: (e: TutorialEvent, ctx: StepCtx) => boolean;
}

export interface StepCtx {
  /** Unit type of an entity id (ladder-bearer check). */
  typeOf: (id: number) => string | undefined;
}

const cmd =
  (t: Command['t'], extra?: (c: Command) => boolean, anyResult = false) =>
  (e: TutorialEvent): boolean =>
    e.k === 'cmd' && e.cmd.t === t && (anyResult || e.ok) && (!extra || extra(e.cmd));

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    id: 'camera',
    round: 1,
    title: 'Commander view',
    text: 'You command from above. Pan with the screen edge or the middle mouse button, zoom with the wheel, rotate with Alt + middle mouse.',
    done: (e) => e.k === 'cam',
  },
  {
    id: 'supply',
    round: 1,
    title: 'Build an economy',
    text: 'Open the Build tab, pick a Supply Camp and click the green zone to place it. It earns gold every second.',
    done: cmd('place', (c) => c.t === 'place' && c.structureType === 'supplyCamp'),
  },
  {
    id: 'armory',
    round: 1,
    title: 'Unlock units',
    text: 'More unit types need their building. Place an Armory: it unlocks shield bearers and ladder bearers (locked buttons name the building they need).',
    done: cmd('place', (c) => c.t === 'place' && c.structureType === 'armory'),
  },
  {
    id: 'buy',
    round: 1,
    title: 'Buy and queue units',
    text: 'Click a unit button to buy it. Without enough gold the order waits in a queue (see Queued in the top bar) and spawns when the gold arrives; right-click a queue icon to cancel it.',
    done: cmd('buyUnits'),
  },
  {
    id: 'move',
    round: 1,
    title: 'Move your units',
    text: 'Press Ready. In battle, select units (drag a box) and right-click the ground to move them.',
    done: cmd('order', (c) => c.t === 'order' && (c.kind === 'move' || c.kind === 'attackMove')),
  },
  {
    id: 'attack',
    round: 1,
    title: 'Attack',
    text: 'With units selected, right-click an enemy to attack it. Units only shoot at enemies your side can see.',
    done: cmd('order', (c) => c.t === 'order' && c.kind === 'attackTarget'),
  },
  {
    id: 'hero-enter',
    round: 1,
    title: 'Hero mode',
    text: 'Press F to step into your hero and fight in first person.',
    pause: true,
    done: cmd('heroMode', (c) => c.t === 'heroMode' && c.on),
  },
  {
    id: 'hero-q',
    round: 1,
    title: 'Abilities',
    text: 'Press Q to use your first ability.',
    done: (e) => e.k === 'cast' && e.key === 'Q',
  },
  {
    id: 'hero-exit',
    round: 1,
    title: 'Back to command',
    text: 'Press F again to return to the commander view.',
    done: cmd('heroMode', (c) => c.t === 'heroMode' && !c.on),
  },
  {
    id: 'ladder',
    round: 1,
    title: 'Ladders',
    text: 'Buy a ladder bearer, select it and click an outer wall segment: it builds a ladder there that your units can climb.',
    pause: true,
    done: (e, ctx) =>
      cmd('order', (c) => {
        if (c.t !== 'order' || c.kind !== 'move') return false;
        return c.unitIds.some((id) => ctx.typeOf(id) === 'ladderBearer');
      })(e),
  },
  {
    id: 'core',
    round: 1,
    title: 'Destroy the core',
    text: 'Break through and destroy the enemy core. In this tutorial it has only 2500 HP.',
    done: (e) => e.k === 'roundEnd' && e.round === 1,
  },
  {
    id: 'tower',
    round: 2,
    title: 'Now you defend',
    text: 'Roles swap. Pick an arrow tower in the build panel and click the ground to place it.',
    pause: true,
    done: cmd('place', (c) => c.t === 'place' && c.structureType === 'arrowTower'),
  },
  {
    id: 'spikes',
    round: 2,
    title: 'Traps',
    text: 'Traps are hidden from the enemy. Place spikes on route R1.',
    done: cmd('place', (c) => c.t === 'place' && c.structureType === 'spikes'),
  },
  {
    id: 'guards',
    round: 2,
    title: 'Guards',
    text: 'Buy guards to hold your castle.',
    done: cmd('buyGuard'),
  },
  {
    id: 'repair',
    round: 2,
    title: 'Repair',
    text: 'Select a wall segment and press Repair. Damaged walls cost gold to fix.',
    done: cmd('repair', undefined, true),
  },
  {
    id: 'wheel',
    round: 2,
    title: 'Command wheel',
    text: 'Press Ready, then F for hero mode and hold G to open the command wheel. Move the mouse and release.',
    done: cmd('wheel', undefined, true),
  },
  {
    id: 'survive',
    round: 2,
    title: 'Survive',
    text: 'Hold out until the shortened battle ends.',
    done: (e) => e.k === 'roundEnd' && e.round === 2,
  },
];

export type TutorialControl = 'pause' | 'resume';

export class TutorialDirector {
  index = 0;
  finished = false;
  /** The current step's pause is active (waiting for "Continue"). */
  waiting = false;
  /** Round of the running match; steps of another round stay hidden. */
  round = 1;
  private entered = -1;
  version = 0;

  constructor(
    private readonly ctx: StepCtx,
    private readonly onControl: (c: TutorialControl) => void = () => undefined,
    private readonly onChange: () => void = () => undefined,
    readonly steps: readonly TutorialStep[] = TUTORIAL_STEPS,
  ) {
    this.enter();
  }

  get step(): TutorialStep | null {
    return this.finished ? null : (this.steps[this.index] ?? null);
  }

  /** The panel for the current step is shown only in its own round. */
  get visible(): TutorialStep | null {
    const s = this.step;
    return s && s.round === this.round ? s : null;
  }

  setRound(r: number): void {
    if (r === this.round) return;
    this.round = r;
    this.enter();
    this.changed();
  }

  private enter(): void {
    const s = this.step;
    if (!s || s.round !== this.round || this.entered === this.index) return;
    this.entered = this.index;
    if (s.pause) {
      this.waiting = true;
      this.onControl('pause');
    }
  }

  /** "Continue" on a paused step panel. */
  dismiss(): void {
    if (!this.waiting) return;
    this.waiting = false;
    this.onControl('resume');
    this.changed();
  }

  feed(e: TutorialEvent): void {
    const s = this.step;
    if (!s || s.round !== this.round) return;
    if (!s.done(e, this.ctx)) return;
    this.advance();
  }

  /** Completes the current step without the action (test hook, "Skip step"). */
  advance(): void {
    if (this.waiting) {
      this.waiting = false;
      this.onControl('resume');
    }
    this.index++;
    if (this.index >= this.steps.length) {
      this.finished = true;
      this.onControl('pause');
    } else this.enter();
    this.changed();
  }

  private changed(): void {
    this.version++;
    this.onChange();
  }
}

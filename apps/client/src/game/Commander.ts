/**
 * Commander-mode interaction (UNIT_CONTROL v1.2 §3-§5, TECH_PLAN §11.4): selection (LMB click,
 * LMB box, Shift adds / toggles, Ctrl removes, double-click / Q same type, `.` idle, Ctrl+A army,
 * control groups 0-9), orders (RMB ground = Move, RMB enemy = Attack, RMB drag = line formation,
 * A / P / G + click = Fight / Patrol / Guard, S Stop, H Hold, Shift queues, RMB with a production
 * building selected = rally point), the DEF build ghost (R rotates, wall drag-line, Shift keeps
 * placing, RMB / Esc cancels), ATT ability targeting. MMB drags move the camera
 * (`commanderInput.ts`). React panels call the action methods; the HUD reads the public fields.
 */
import { keyOf } from '../settings/keys';
import {
  ABILITIES,
  BUILDING_TYPES,
  BUILT_STRUCTURE_TYPES,
  STRUCTURE_STATS,
  placementZones,
  UI,
  FORMATION,
  UNIT_ROLE,
  anchorForPoint,
  formationLayout,
  rectOfBuilt,
  staticPlacement,
  wallLine,
  type AbilityId,
  type AttUnitType,
  type BuiltMap,
  type BuiltStructureType,
  type Command,
  type PlaceableType,
  type CommandResult,
  type DefGuardType,
  type EntityId,
  type FormationPreset,
  type Rect,
  type UnitRole,
  type UnitType,
  type UpgradeId,
  type Vec2,
  type ViewEntity,
} from '@siege/shared';
import type { GameRenderer, GroundPick } from '../render/GameRenderer';
import type { FormationGhost, GhostPiece } from '../render/overlays';
import type { MatchState } from './MatchState';
import {
  LINE_DRAG_PX,
  boxResult,
  leftClickAction,
  sameTypeIds,
  type ClickTarget,
} from '../input/mapping';
import { ORDER_REASONS, isIdle, isProductionType, nextPreset } from './orders';
import { MarkerBoard } from './markers';
import { OrderTracker, buildOrderLines, type LineUnit, type OrderName } from './orderTracker';
import { cursorFor, type CursorKind } from './cursors';
import { boxSelect, nearestOnScreen, type Pickable, type ScreenRect } from './selection';

export type Mode =
  | { k: 'none' }
  | { k: 'attackMove' }
  | { k: 'patrol'; points: Vec2[] }
  | { k: 'guard' }
  | { k: 'build'; type: PlaceableType; rot: number; moveId: EntityId | null }
  | { k: 'ability'; ability: AbilityId };

export interface Toast {
  id: number;
  text: string;
  at: number;
}

/** Infantry radius (m) the ghost spaces its slots with (the server uses the group's largest). */
const GHOST_RADIUS = 0.5;
/** Command `kind` → order name of the markers / order lines (K1, K2). */
const ORDER_NAME: Partial<Record<string, OrderName>> = {
  move: 'move',
  attackMove: 'fight',
  attackTarget: 'attack',
  patrol: 'patrol',
  guard: 'guard',
};
const WALL_TYPES: readonly string[] = ['woodWall', 'stoneWall'];
const BUILT_TYPES = new Set<string>(BUILT_STRUCTURE_TYPES);
/** Everything with a placement footprint (walls, towers, traps and v1.1 buildings). */
const PLACED_TYPES = new Set<string>([...BUILT_STRUCTURE_TYPES, ...BUILDING_TYPES]);

/** Human-readable command rejection reasons (sim `reject(...)` codes). */
const REASONS: Record<string, string> = {
  gold: 'Not enough gold',
  phase: 'Not possible in this phase',
  overtime: 'Only traps in overtime',
  zone: 'Cannot build here',
  stairs: 'Blocks the stairs',
  cellar_exit: 'Blocks the cellar exit',
  blocked: 'Cell is blocked',
  occupied: 'Space is occupied',
  has_archer: 'This wall already has an archer',
  units: 'Units are in the way',
  cooldown: 'On cooldown',
  pop_limit: 'Army limit reached',
  bot_only: 'Waves are bot-only: command your units directly',
  no_vision: 'No vision there',
  point: 'Invalid target point',
  target: 'Invalid target',
  not_in_loadout: 'Ability not in the loadout',
  side: 'Not your side',
  round: 'Allowed from round 2',
  upgrade: 'Upgrade not available',
  not_found: 'Not found',
  rebuild_blocked: 'Enemies too close',
  dead: 'Your hero is dead',
  already: 'Already done',
  no_units: 'No units to command',
  ability: 'Ability not available',
  option: 'Unknown option',
};
export const reasonText = (r: string, order = false): string =>
  (order ? ORDER_REASONS[r] : undefined) ?? REASONS[r] ?? ORDER_REASONS[r] ?? r.replace(/_/g, ' ');

export class Commander {
  selection = new Set<number>();
  groups = new Map<number, number[]>();
  mode: Mode = { k: 'none' };
  /** Box being dragged (CSS px relative to the canvas). */
  box: ScreenRect | null = null;
  guardSpawn: 'core' | EntityId = 'core';
  menuOpen = false;
  /** Hero mode owns mouse and keys (TECH_PLAN §11.5): the commander ignores them. */
  suspended = false;
  scoreboard = false;
  toasts: Toast[] = [];
  /** Bumped on every UI-visible change. */
  version = 0;

  /** Roles switched off in the selection panel (S5): their units get no orders. */
  roleOff = new Set<UnitRole>();
  /** F5: preset of the next line drag (the V key cycles it while dragging). */
  preset: FormationPreset = 'line';
  /** The line being dragged with the right button (world metres), null when none. */
  lineDrag: { p0: Vec2; p1: Vec2 } | null = null;
  /** What the cursor shows (K7). */
  cursor: CursorKind = 'normal';
  /** K1: markers of the orders just given; K2: what each unit was told (for the order lines). */
  readonly markers = new MarkerBoard();
  readonly tracker = new OrderTracker();
  /** K1: unit acknowledge sound, set by the game client. */
  onAck: (() => void) | null = null;
  /** Shift held: order lines of every own unit, not only the selected (K2). */
  shiftHeld = false;

  private down: {
    x: number;
    y: number;
    shift: boolean;
    ctrl: boolean;
    ground: GroundPick | null;
  } | null = null;
  private rdown: { x: number; y: number; ground: GroundPick | null; dragging: boolean } | null =
    null;
  private hoverEnemy = false;
  private mouse: { x: number; y: number } | null = null;
  private lastGroupKey = { n: 0, at: 0 };
  private nextToast = 1;
  private readonly off: (() => void)[] = [];

  constructor(
    private readonly el: HTMLElement,
    private readonly r: GameRenderer,
    private readonly state: MatchState,
    private readonly map: BuiltMap,
    private readonly send: (c: Command) => Promise<CommandResult>,
    private readonly focus: (x: number, z: number) => void,
  ) {
    const on = <K extends keyof WindowEventMap>(
      t: Window | HTMLElement,
      type: K,
      fn: (ev: WindowEventMap[K]) => void,
    ): void => {
      t.addEventListener(type, fn as EventListener);
      this.off.push(() => t.removeEventListener(type, fn as EventListener));
    };
    on(el, 'mousedown', (ev) => !this.suspended && this.onDown(ev));
    on(window, 'mousemove', (ev) => !this.suspended && this.onMove(ev));
    on(window, 'mouseup', (ev) => !this.suspended && this.onUp(ev));
    on(el, 'dblclick', (ev) => !this.suspended && this.onDouble(ev));
    on(el, 'contextmenu', (ev) => ev.preventDefault());
    on(window, 'keydown', (ev) => this.onKey(ev));
    on(window, 'keyup', (ev) => {
      if (ev.code === keyOf('scoreboard')) this.set(() => (this.scoreboard = false));
      this.modKeys(ev);
    });
    on(window, 'keydown', (ev) => this.modKeys(ev));
    on(window, 'blur', () => {
      this.shiftHeld = false;
      this.r.entities.altBars = false;
    });
  }

  // ------------------------------------------------------------------ helpers

  private changed(): void {
    this.version++;
  }

  private set(fn: () => void): void {
    fn();
    this.changed();
  }

  private local(ev: MouseEvent): { x: number; y: number } {
    const b = this.el.getBoundingClientRect();
    return { x: ev.clientX - b.left, y: ev.clientY - b.top };
  }

  toast(text: string): void {
    const now = performance.now();
    this.toasts = [
      ...this.toasts.filter((t) => now - t.at < UI.toastSeconds * 1000),
      { id: this.nextToast++, text, at: now },
    ].slice(-3);
    this.changed();
  }

  /** Sends a command; a rejection shows its reason as a toast. */
  async cmd(c: Command): Promise<CommandResult> {
    const res = await this.send(c);
    if (!res.ok) this.toast(reasonText(res.reason, c.t === 'order' || c.t === 'setStance'));
    return res;
  }

  get side(): 'ATT' | 'DEF' {
    return this.state.side;
  }

  private ent(id: number): ViewEntity | undefined {
    return this.state.latest.get(id);
  }

  /** Own units and the own hero in the selection (order recipients, minus roles switched off). */
  ownSelectedUnits(): EntityId[] {
    const out: EntityId[] = [];
    for (const id of this.selection) {
      const e = this.ent(id);
      if (!e || e.side !== this.side || (e.kind !== 'Unit' && e.kind !== 'Hero')) continue;
      if (e.kind === 'Unit' && this.roleOff.has(UNIT_ROLE[e.type as UnitType])) continue;
      out.push(id as EntityId);
    }
    return out;
  }

  /** The single selected structure, if any. */
  selectedStructure(): ViewEntity | null {
    if (this.selection.size !== 1) return null;
    const e = this.ent([...this.selection][0]!);
    return e && e.kind === 'Structure' ? e : null;
  }

  /** Keys that must not jump the camera right now. */
  blocksKey(_code: string): boolean {
    return this.menuOpen;
  }

  private ownPickables(): Pickable[] {
    const out: Pickable[] = [];
    for (const id of this.r.entities.ids()) {
      const e = this.ent(id);
      if (!e || e.side !== this.side || (e.kind !== 'Unit' && e.kind !== 'Hero')) continue;
      const p = this.r.entities.positionOf(id);
      if (p) out.push({ id, x: p.x, y: p.y + 1, z: p.z });
    }
    return out;
  }

  private ownStructurePickables(): Pickable[] {
    const out: Pickable[] = [];
    for (const id of this.r.entities.ids()) {
      const e = this.ent(id);
      if (!e || e.side !== this.side || e.kind !== 'Structure') continue;
      const p = this.r.entities.positionOf(id);
      if (p) out.push({ id, x: p.x, y: p.y + 1, z: p.z });
    }
    return out;
  }

  private pickAt(x: number, y: number): number | null {
    const hit = this.r.pickEntity(x, y);
    if (hit !== null && this.ent(hit)) return hit;
    const { w, h } = this.r.viewSize();
    return nearestOnScreen(this.ownPickables(), this.r.viewProj(), w, h, x, y, UI.pickRadiusPx);
  }

  // ------------------------------------------------------------------ mouse

  private onDown(ev: MouseEvent): void {
    const p = this.local(ev);
    if (ev.button === 2) {
      // A right press cancels a pending build / ability; otherwise it starts an order.
      if (this.mode.k === 'build' || this.mode.k === 'ability') {
        this.cancelMode();
        return;
      }
      this.rdown = { ...p, ground: this.r.pickGround(p.x, p.y), dragging: false };
      this.refreshCursor();
      return;
    }
    if (ev.button !== 0) return;
    this.down = {
      ...p,
      shift: ev.shiftKey,
      ctrl: ev.ctrlKey || ev.metaKey,
      ground: this.r.pickGround(p.x, p.y),
    };
  }

  private onMove(ev: MouseEvent): void {
    const p = this.local(ev);
    this.mouse = p;
    const d = this.down;
    if (d && (this.mode.k === 'none' || this.mode.k === 'attackMove')) {
      const far = Math.hypot(p.x - d.x, p.y - d.y) > UI.boxDragPx;
      if (far || this.box) this.set(() => (this.box = { x0: d.x, y0: d.y, x1: p.x, y1: p.y }));
    }
    const rd = this.rdown;
    if (rd && rd.ground) {
      if (!rd.dragging && Math.hypot(p.x - rd.x, p.y - rd.y) > LINE_DRAG_PX) rd.dragging = true;
      if (rd.dragging) {
        const g = this.r.pickGround(p.x, p.y);
        if (g) this.lineDrag = { p0: { x: rd.ground.x, z: rd.ground.z }, p1: { x: g.x, z: g.z } };
      }
    }
    this.hoverEnemy = this.hoverIsEnemy(p.x, p.y);
    this.refreshCursor();
  }

  private hoverIsEnemy(x: number, y: number): boolean {
    if (this.ownSelectedUnits().length === 0) return false;
    const id = this.r.pickEntity(x, y);
    const e = id !== null ? this.ent(id) : undefined;
    return !!e && this.isEnemyTarget(e);
  }

  private isEnemyTarget(e: ViewEntity): boolean {
    return (
      e.side !== this.side &&
      (e.side === 'ATT' || e.side === 'DEF') &&
      e.kind !== 'Projectile' &&
      e.kind !== 'AreaEffect'
    );
  }

  private onUp(ev: MouseEvent): void {
    if (ev.button === 2) return this.onRightUp(ev);
    if (ev.button !== 0 || !this.down) return;
    const d = this.down;
    this.down = null;
    const p = this.local(ev);
    const m = this.mode;
    if (m.k === 'none' || (m.k === 'attackMove' && this.box)) {
      if (m.k === 'attackMove') this.cancelMode();
      if (this.box) {
        const { w, h } = this.r.viewSize();
        const mods = { shift: d.shift, ctrl: d.ctrl };
        let ids = boxSelect(this.ownPickables(), this.r.viewProj(), w, h, this.box);
        // S1: buildings only when the box holds no unit.
        if (ids.length === 0 && !mods.ctrl)
          ids = boxSelect(this.ownStructurePickables(), this.r.viewProj(), w, h, this.box);
        this.box = null;
        this.selection = boxResult(this.unitSelection(), ids, mods);
        this.changed();
      } else {
        this.clickSelect(p.x, p.y, { shift: d.shift, ctrl: d.ctrl });
      }
      return;
    }
    if (m.k === 'build') void this.buildAt(m, d.ground, this.r.pickGround(p.x, p.y), ev.shiftKey);
    else if (m.k === 'attackMove') void this.commandAt('attackMove', p.x, p.y, ev.shiftKey);
    else if (m.k === 'patrol') this.patrolAt(p.x, p.y, ev.shiftKey);
    else if (m.k === 'guard') void this.guardAt(p.x, p.y, ev.shiftKey);
    else if (m.k === 'ability') void this.castAt(m.ability, p.x, p.y);
  }

  /** RMB release: a click is a point / Attack / Guard order, a drag is a line formation. */
  private onRightUp(ev: MouseEvent): void {
    const rd = this.rdown;
    this.rdown = null;
    const line = this.lineDrag;
    this.lineDrag = null;
    this.refreshCursor();
    if (!rd) return;
    const p = this.local(ev);
    const queue = ev.shiftKey;
    const m = this.mode;
    if (rd.dragging && line) {
      const kind = m.k === 'attackMove' ? 'attackMove' : 'move';
      if (m.k !== 'none') this.cancelMode();
      void this.formationOrder(kind, line, queue);
      return;
    }
    if (m.k === 'attackMove') void this.commandAt('attackMove', p.x, p.y, queue);
    else if (m.k === 'patrol') this.patrolAt(p.x, p.y, queue);
    else if (m.k === 'guard') void this.guardAt(p.x, p.y, queue);
    else void this.rightClick(p.x, p.y, queue);
  }

  /** Own units / hero currently selected (structures are never mixed into a unit selection). */
  private unitSelection(): Set<number> {
    return new Set(
      [...this.selection].filter((s) => {
        const k = this.ent(s)?.kind;
        return k === 'Unit' || k === 'Hero';
      }),
    );
  }

  /** LMB click (no drag): select / Shift-toggle / Ctrl-remove (`input/mapping.ts`). */
  private clickSelect(x: number, y: number, mods: { shift: boolean; ctrl: boolean }): void {
    const id = this.pickAt(x, y);
    const e = id !== null ? this.ent(id) : undefined;
    const own = e?.side === this.side;
    const target: ClickTarget = !e
      ? 'ground'
      : own && (e.kind === 'Unit' || e.kind === 'Hero')
        ? 'ownUnit'
        : own
          ? 'ownStructure'
          : e.kind === 'Projectile' || e.kind === 'AreaEffect'
            ? 'ground'
            : e.side === 'ATT' || e.side === 'DEF'
              ? 'enemy'
              : 'neutral';
    switch (leftClickAction(target, mods)) {
      case 'select':
        this.selection = new Set([e!.id]);
        break;
      case 'toggle':
        this.selection = boxResult(this.unitSelection(), [e!.id], mods, true);
        break;
      case 'remove':
        this.selection = boxResult(this.unitSelection(), [e!.id], mods);
        break;
      case 'clear':
        this.selection = new Set();
        break;
      case 'none':
        return;
    }
    this.changed();
  }

  /** Every own unit on screen (S2/S3 helper). */
  private ownOnScreen(): number[] {
    const { w, h } = this.r.viewSize();
    return boxSelect(this.ownPickables(), this.r.viewProj(), w, h, {
      x0: 0,
      y0: 0,
      x1: w,
      y1: h,
    });
  }

  /** Q: every own unit on screen whose type is in the current selection (TECH_PLAN §11.4). */
  selectSameType(): void {
    const types = new Set<string>();
    for (const id of this.ownSelectedUnits()) {
      const t = this.ent(id)?.type;
      if (t) types.add(t);
    }
    if (types.size === 0) return;
    const onScreen = this.ownOnScreen().map((id) => ({ id, type: this.ent(id)?.type ?? '' }));
    this.selection = boxResult(this.unitSelection(), sameTypeIds(types, onScreen), true);
    this.changed();
  }

  /** S3: every own unit without an order that is not fighting. */
  selectIdle(): void {
    const ids = this.ownUnitIds().filter((id) => isIdle(this.ent(id)!));
    if (ids.length === 0) {
      this.toast('No idle units');
      return;
    }
    this.selection = new Set(ids);
    this.changed();
  }

  /** S3: the whole army (units, no hero, no buildings). */
  selectArmy(): void {
    const ids = this.ownUnitIds().filter((id) => this.ent(id)!.kind === 'Unit');
    if (ids.length === 0) return;
    this.selection = new Set(ids);
    this.changed();
  }

  /** Own units and the own hero, in id order. */
  private ownUnitIds(): number[] {
    const out: number[] = [];
    for (const e of this.state.latest.values()) {
      if (e.side === this.side && (e.kind === 'Unit' || e.kind === 'Hero')) out.push(e.id);
    }
    return out.sort((a, b) => a - b);
  }

  /** Double-click: every visible own unit of the clicked type (TECH_PLAN §11.4). */
  private onDouble(ev: MouseEvent): void {
    if (this.mode.k !== 'none') return;
    const p = this.local(ev);
    const id = this.pickAt(p.x, p.y);
    const e = id !== null ? this.ent(id) : undefined;
    if (!e || e.side !== this.side || e.kind !== 'Unit') return;
    const same = this.ownOnScreen().filter((i) => this.ent(i)?.type === e.type);
    this.selection = boxResult(this.unitSelection(), same, ev.shiftKey);
    this.changed();
  }

  // ------------------------------------------------------------------ orders

  /** Shift (order lines of all units) and Alt (all health bars) follow the keys. */
  private modKeys(ev: KeyboardEvent): void {
    this.shiftHeld = ev.shiftKey;
    this.r.entities.altBars = ev.altKey;
  }

  /**
   * Marker + result handling shared by every unit order (K1): the marker appears at once; a reject
   * or an `approx` result turns it grey (approx also moves it) and the toast says why. An accepted
   * order is recorded for the order lines.
   */
  private async send1(
    c: Extract<Command, { t: 'order' }>,
    mx: number,
    mz: number,
    points?: Vec2[],
  ): Promise<void> {
    const kind = ORDER_NAME[c.kind];
    const key = kind ? this.markers.add(kind, mx, mz, performance.now()) : 0;
    const res = await this.cmd(c);
    if (!kind) return;
    if (!res.ok) {
      this.markers.grey(key, reasonText(res.reason, true));
      return;
    }
    const target = c.kind === 'attackTarget' || c.kind === 'guard' ? (c.targetId ?? 0) : 0;
    this.tracker.record(
      c.unitIds as number[],
      {
        id: res.orderId ?? 0,
        kind,
        points: points ?? (res.approx ? [res.approx] : [{ x: mx, z: mz }]),
        targetId: target,
      },
      !!c.queue,
    );
    if (res.approx) {
      this.markers.grey(key, 'Target unreachable: going to the nearest point', res.approx);
      this.toast('Target unreachable: going to the nearest point');
    }
    this.onAck?.();
  }

  /** RMB click without a pending command: Attack (enemy), rally (production building), Move. */
  private async rightClick(x: number, y: number, queue: boolean): Promise<void> {
    const units = this.ownSelectedUnits();
    const id = this.r.pickEntity(x, y);
    const e = id !== null ? this.ent(id) : undefined;
    if (units.length === 0) {
      this.rally('move', x, y);
      return;
    }
    if (e && this.isEnemyTarget(e)) {
      await this.send1(
        { t: 'order', unitIds: units, kind: 'attackTarget', targetId: e.id, queue },
        e.x,
        e.z,
      );
      return;
    }
    await this.commandAt('move', x, y, queue);
  }

  /** Move / Fight to the ground point under the cursor. */
  private async commandAt(
    kind: 'move' | 'attackMove',
    x: number,
    y: number,
    queue: boolean,
  ): Promise<void> {
    const units = this.ownSelectedUnits();
    const g = this.r.pickGround(x, y);
    if (kind === 'attackMove' && !queue) this.cancelMode();
    if (units.length === 0) {
      if (g) this.rally(kind, x, y);
      return;
    }
    if (!g) {
      this.toast('Invalid target point');
      return;
    }
    await this.send1(
      { t: 'order', unitIds: units, kind, point: { x: g.x, z: g.z }, layer: g.layer, queue },
      g.x,
      g.z,
    );
  }

  /** §7: a ground order with only a production building selected sets its rally point. */
  private rally(kind: 'move' | 'attackMove', x: number, y: number): void {
    const b = [...this.selection]
      .map((id) => this.ent(id))
      .filter(
        (e): e is ViewEntity =>
          !!e && e.kind === 'Structure' && e.side === this.side && isProductionType(e.type),
      );
    const g = this.r.pickGround(x, y);
    if (b.length === 0 || !g) return;
    this.markers.add(kind === 'move' ? 'move' : 'fight', g.x, g.z, performance.now());
    void this.cmd({ t: 'order', unitIds: b.map((e) => e.id), kind, point: { x: g.x, z: g.z } });
    if (kind === 'attackMove') this.cancelMode();
    this.toast(kind === 'move' ? 'Rally point set' : 'Rally point set (fight)');
  }

  /** F1: Move / Fight to a dragged line. Short lines never get here (< LINE_DRAG_PX). */
  private async formationOrder(
    kind: 'move' | 'attackMove',
    line: { p0: Vec2; p1: Vec2 },
    queue: boolean,
  ): Promise<void> {
    const units = this.ownSelectedUnits();
    if (units.length === 0) return;
    const mid = { x: (line.p0.x + line.p1.x) / 2, z: (line.p0.z + line.p1.z) / 2 };
    await this.send1(
      {
        t: 'order',
        unitIds: units,
        kind,
        point: mid,
        queue,
        formation: { p0: line.p0, p1: line.p1, preset: this.preset },
      },
      mid.x,
      mid.z,
    );
  }

  /** P mode: each click adds a patrol point; Shift keeps collecting, a plain click sends. */
  private patrolAt(x: number, y: number, more: boolean): void {
    const m = this.mode;
    const g = this.r.pickGround(x, y);
    if (m.k !== 'patrol' || !g) return;
    const points = [...m.points, { x: g.x, z: g.z }];
    if (more) {
      this.markers.add('patrol', g.x, g.z, performance.now());
      this.setMode({ k: 'patrol', points });
      return;
    }
    const units = this.ownSelectedUnits();
    this.cancelMode();
    if (units.length === 0) return;
    void this.send1(
      {
        t: 'order',
        unitIds: units,
        kind: 'patrol',
        point: points[0]!,
        points: points.slice(1),
        layer: g.layer,
      },
      g.x,
      g.z,
      points,
    );
  }

  /** G mode: click an own unit to guard it. */
  private async guardAt(x: number, y: number, queue: boolean): Promise<void> {
    const id = this.pickAt(x, y);
    const e = id !== null ? this.ent(id) : undefined;
    const units = this.ownSelectedUnits().filter((u) => u !== id);
    this.cancelMode();
    if (!e || e.side !== this.side || (e.kind !== 'Unit' && e.kind !== 'Hero')) {
      this.toast('Guard: click a friendly unit');
      return;
    }
    if (units.length === 0) return;
    await this.send1(
      { t: 'order', unitIds: units, kind: 'guard', targetId: e.id, queue },
      e.x,
      e.z,
    );
  }

  order(kind: 'stop' | 'hold'): void {
    const units = this.ownSelectedUnits();
    if (units.length > 0) void this.cmd({ t: 'order', unitIds: units, kind });
  }

  /** F5: next formation preset (V). */
  cyclePreset(): void {
    this.set(() => (this.preset = nextPreset(this.preset)));
  }

  /** S5: toggles whether a role in the selection receives orders. */
  toggleRole(role: UnitRole): void {
    this.set(() => {
      if (this.roleOff.has(role)) this.roleOff.delete(role);
      else this.roleOff.add(role);
    });
  }

  /** S6: narrows the selection to one unit type, or drops that type from it. */
  narrowToType(type: string, remove: boolean): void {
    const next = [...this.selection].filter((id) => (this.ent(id)?.type === type) !== remove);
    this.selection = new Set(next);
    this.changed();
  }

  // ------------------------------------------------------------------ cursor

  /** K7: the cursor for the current mode / hover; written to the canvas element. */
  private refreshCursor(): void {
    const m = this.mode;
    let k: CursorKind = 'normal';
    if (m.k === 'attackMove') k = 'attackMove';
    else if (m.k === 'patrol') k = 'patrol';
    else if (m.k === 'guard') k = 'guard';
    else if (m.k === 'build' || m.k === 'ability') k = 'normal';
    else if (this.rdown) k = this.ownSelectedUnits().length > 0 ? 'move' : 'normal';
    else if (this.hoverEnemy) k = 'attack';
    if (m.k !== 'none' && m.k !== 'build' && m.k !== 'ability' && this.mouse) {
      if (!this.r.pickGround(this.mouse.x, this.mouse.y)) k = 'invalid';
    }
    if (k === this.cursor && this.el.style.cursor) return;
    this.cursor = k;
    this.el.style.cursor = cursorFor(k);
  }

  // ------------------------------------------------------------------ keys

  private onKey(ev: KeyboardEvent): void {
    const t = ev.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
    if (this.suspended && ev.code !== 'Escape' && ev.code !== keyOf('scoreboard')) return;
    if (ev.code === 'Escape') {
      if (this.mode.k !== 'none') this.cancelMode();
      else this.set(() => (this.menuOpen = !this.menuOpen));
      return;
    }
    if (this.menuOpen) return;
    if (ev.code === keyOf('scoreboard')) {
      ev.preventDefault();
      if (!this.scoreboard) this.set(() => (this.scoreboard = true));
      return;
    }
    // F5: cycle the preset of the line being dragged (works while the button is held).
    if (ev.code === keyOf('formationPreset') && !ev.ctrlKey) {
      this.cyclePreset();
      return;
    }
    if (ev.repeat) return;
    const ctrl = ev.ctrlKey || ev.metaKey;
    const units = this.ownSelectedUnits().length > 0;
    const army = keyOf('selectArmy');
    if (ctrl && ev.code === army) {
      ev.preventDefault();
      this.selectArmy();
    } else if (ctrl && /^Digit[0-9]$/.test(ev.code)) {
      ev.preventDefault();
      const n = Number(ev.code.slice(5));
      this.groups.set(n, this.ownSelectedUnits());
      this.toast(`Group ${n} set`);
    } else if (ctrl) {
      return;
    } else if (ev.code === keyOf('attackMove') && units) this.setMode({ k: 'attackMove' });
    else if (ev.code === keyOf('patrol') && units) this.setMode({ k: 'patrol', points: [] });
    else if (ev.code === keyOf('guard') && units) this.setMode({ k: 'guard' });
    else if (ev.code === keyOf('stop') && units) this.order('stop');
    else if (ev.code === keyOf('hold') && units) this.order('hold');
    else if (ev.code === keyOf('selectSameType') && units) this.selectSameType();
    else if (ev.code === keyOf('selectIdle')) this.selectIdle();
    else if (ev.code === keyOf('rotateBuild') && this.mode.k === 'build') {
      const m = this.mode;
      this.setMode({ ...m, rot: (m.rot + 1) % 4 });
    } else if (/^Digit[0-9]$/.test(ev.code)) {
      const n = Number(ev.code.slice(5));
      if (ev.shiftKey) this.addToGroup(n);
      else this.selectGroup(n);
    }
  }

  /** S4: Shift+N adds the selected units to group N. */
  private addToGroup(n: number): void {
    const cur = (this.groups.get(n) ?? []).filter((id) => this.ent(id));
    const merged = [...new Set([...cur, ...this.ownSelectedUnits()])];
    this.groups.set(n, merged);
    this.toast(`Group ${n}: ${merged.length} units`);
  }

  selectGroup(n: number): void {
    const ids = (this.groups.get(n) ?? []).filter((id) => this.ent(id));
    this.groups.set(n, ids);
    if (ids.length === 0) return;
    this.selection = new Set(ids);
    const now = performance.now();
    if (this.lastGroupKey.n === n && now - this.lastGroupKey.at < UI.groupDoubleTapMs) {
      this.focusIds(ids);
    }
    this.lastGroupKey = { n, at: now };
    this.changed();
  }

  focusIds(ids: readonly number[]): void {
    let x = 0;
    let z = 0;
    let k = 0;
    for (const id of ids) {
      const e = this.ent(id);
      if (!e) continue;
      x += e.x;
      z += e.z;
      k++;
    }
    if (k > 0) this.focus(x / k, z / k);
  }

  setMenu(open: boolean): void {
    this.set(() => (this.menuOpen = open));
  }

  // ------------------------------------------------------------------ modes

  setMode(m: Mode): void {
    this.mode = m;
    this.box = null;
    this.down = null;
    this.rdown = null;
    this.lineDrag = null;
    this.refreshCursor();
    this.changed();
  }

  cancelMode(): void {
    this.setMode({ k: 'none' });
    this.r.overlays.setGhost(null);
    this.r.overlays.setAbilityRing(null);
  }

  startBuild(type: PlaceableType): void {
    this.setMode({ k: 'build', type, rot: 0, moveId: null });
  }

  startMove(id: EntityId): void {
    const e = this.ent(id);
    if (!e || !BUILT_TYPES.has(e.type)) return;
    const rot = ((Math.round(e.yaw / (Math.PI / 2)) % 4) + 4) % 4;
    this.setMode({ k: 'build', type: e.type as BuiltStructureType, rot, moveId: id });
  }

  startAbility(a: AbilityId): void {
    this.setMode({ k: 'ability', ability: a });
  }

  // ------------------------------------------------------------------ build (DEF)

  /**
   * K3: translucent slots of the line being dragged, one per selected unit with its role. The
   * layout is the server's (`formationLayout`), so the ghost shows where units will stand.
   */
  formationGhost(): FormationGhost | null {
    const d = this.lineDrag;
    if (!d) return null;
    const roles: UnitRole[] = [];
    for (const id of this.ownSelectedUnits()) {
      const e = this.ent(id);
      roles.push(e && e.kind === 'Unit' ? UNIT_ROLE[e.type as UnitType] : 'melee');
    }
    if (roles.length === 0) return null;
    const rank = { melee: 0, ranged: 1, siege: 2, support: 2 } as const;
    roles.sort((a, b) => rank[a] - rank[b]);
    const dx = d.p1.x - d.p0.x;
    const dz = d.p1.z - d.p0.z;
    const len = Math.hypot(dx, dz);
    const dl = len || 1;
    const ux = dx / dl;
    const uz = dz / dl;
    const fx = uz;
    const fz = -ux;
    const mx = (d.p0.x + d.p1.x) / 2;
    const mz = (d.p0.z + d.p1.z) / 2;
    const slots = formationLayout(
      this.preset,
      roles.length,
      len,
      2 * GHOST_RADIUS * FORMATION.spacing,
    );
    return {
      p0: d.p0,
      p1: d.p1,
      preset: this.preset,
      slots: slots.map((sl, i) => ({
        x: mx + ux * sl.lat - fx * sl.back,
        z: mz + uz * sl.lat - fz * sl.back,
        role: roles[i]!,
      })),
    };
  }

  /** Ghost pieces for the current build mode at the cursor (validity per §5.2). */
  private ghostPieces(): GhostPiece[] | null {
    const m = this.mode;
    if (m.k !== 'build' || !this.mouse) return null;
    const cur = this.r.pickGround(this.mouse.x, this.mouse.y);
    if (!cur) return null;
    const from = this.down?.ground;
    const anchors = this.anchors(m, from ?? null, cur);
    const stats = STRUCTURE_STATS[m.type];
    return anchors.cells.map((c) => {
      const chk = staticPlacement(this.map, m.type, c.x, c.z, anchors.rot);
      const rect = chk.ok ? chk.rect : { x0: c.x, z0: c.z, x1: c.x + 1, z1: c.z + 1 };
      const free = chk.ok && !this.overlaps(rect, chk.layer, m.moveId);
      return {
        rect: chk.ok ? chk.rect : rect,
        layer: chk.ok ? chk.layer : 0,
        ok: free,
        height: stats.height,
      };
    });
  }

  private anchors(
    m: Extract<Mode, { k: 'build' }>,
    from: GroundPick | null,
    cur: GroundPick,
  ): { cells: { x: number; z: number }[]; rot: number } {
    if (WALL_TYPES.includes(m.type) && m.moveId === null && from) {
      return wallLine(m.type as BuiltStructureType, from, cur, UI.maxWallPieces);
    }
    return { cells: [anchorForPoint(m.type, cur.x, cur.z, m.rot)], rot: m.rot };
  }

  /** Overlap with visible structures and units (the dynamic part of the §5.2 rule). */
  private overlaps(rect: Rect, layer: 0 | 1, ignore: EntityId | null): boolean {
    for (const e of this.state.latest.values()) {
      if (e.id === ignore || e.layer !== layer) continue;
      if (e.kind === 'Structure') {
        if (!PLACED_TYPES.has(e.type)) continue;
        const r = rectOfBuilt(e.type as PlaceableType, e.x, e.z, e.yaw);
        if (r.x0 < rect.x1 && r.x1 > rect.x0 && r.z0 < rect.z1 && r.z1 > rect.z0) return true;
      } else if (e.kind === 'Unit' || e.kind === 'Hero') {
        const dx = Math.max(rect.x0 - e.x, 0, e.x - rect.x1);
        const dz = Math.max(rect.z0 - e.z, 0, e.z - rect.z1);
        if (Math.hypot(dx, dz) < 0.45) return true;
      }
    }
    return false;
  }

  /** Total cost of the pieces under the cursor (wall drag-line shows it before release). */
  buildPreview(): { pieces: number; cost: number; valid: number } | null {
    const g = this.ghostPieces();
    if (!g || this.mode.k !== 'build') return null;
    const cost = this.mode.moveId ? 0 : STRUCTURE_STATS[this.mode.type].cost;
    const valid = g.filter((p) => p.ok).length;
    return { pieces: g.length, cost: cost * valid, valid };
  }

  private async buildAt(
    m: Extract<Mode, { k: 'build' }>,
    from: GroundPick | null,
    cur: GroundPick | null,
    shift: boolean,
  ): Promise<void> {
    if (!cur) return;
    const a = this.anchors(m, from, cur);
    if (!shift) this.cancelMode();
    if (m.moveId !== null) {
      const c = a.cells[0]!;
      const res = await this.cmd({ t: 'move', id: m.moveId, cell: c, rot: a.rot });
      if (res.ok) this.selection = new Set([m.moveId]);
      this.changed();
      return;
    }
    for (const c of a.cells) {
      const res = await this.cmd({ t: 'place', structureType: m.type, cell: c, rot: a.rot });
      if (!res.ok && res.reason === 'gold') break;
    }
  }

  sell(id: EntityId): void {
    void this.cmd({ t: 'sell', id }).then((r) => {
      if (r.ok) this.set(() => this.selection.delete(id));
    });
  }

  upgrade(id: EntityId, upgrade: UpgradeId): void {
    void this.cmd({ t: 'upgrade', id, upgrade });
  }

  repair(id: EntityId, on: boolean): void {
    void this.cmd(on ? { t: 'repair', id } : { t: 'cancelRepair', id });
  }

  rebuild(id: EntityId): void {
    void this.cmd({ t: 'rebuild', id });
  }

  /** Buys a wall archer on a wall segment (2026-12-11). */
  buyWallArcher(wallId: EntityId): void {
    void this.cmd({ t: 'buyWallArcher', wallId });
  }

  buyGuard(type: DefGuardType, count: number, spawnAt?: EntityId): void {
    const spawn = spawnAt ?? this.guardSpawn;
    if (spawn !== 'core' && !this.ent(spawn)) this.guardSpawn = 'core';
    void this.cmd({
      t: 'buyGuard',
      guardType: type,
      count,
      spawn: spawnAt ?? this.guardSpawn,
    });
  }

  setGuardSpawn(s: 'core' | EntityId): void {
    this.set(() => (this.guardSpawn = s));
  }

  /** Own reinforcement gates (DEF). */
  reinforcementGates(): ViewEntity[] {
    return [...this.state.latest.values()].filter(
      (e) => e.type === 'reinforcementGate' && e.side === 'DEF' && this.side === 'DEF',
    );
  }

  callReinforcements(gateId?: EntityId): void {
    const gate = gateId ?? (this.reinforcementGates()[0]?.id as EntityId | undefined);
    if (gate === undefined) {
      this.toast('Build a reinforcement gate first');
      return;
    }
    void this.cmd({ t: 'callReinforcements', gateId: gate });
  }

  // ------------------------------------------------------------------ ATT

  buyUnits(type: AttUnitType, count: number, buildingId?: EntityId): void {
    void this.cmd({ t: 'buyUnits', unitType: type, count, buildingId });
  }

  /** C4-2: right-click on a queue icon removes the newest queued item of that type. */
  cancelQueued(buildingId: EntityId | 0, unitType: UnitType): void {
    void this.cmd({ t: 'cancelQueued', buildingId, unitType });
  }

  private async castAt(a: AbilityId, x: number, y: number): Promise<void> {
    const g = this.r.pickGround(x, y);
    this.cancelMode();
    if (!g) return;
    let structureId: EntityId | undefined;
    if (a === 'freezeWall') {
      const id = this.r.pickEntity(x, y);
      const e = id !== null ? this.ent(id) : undefined;
      structureId = e && isWallOrGate(e) ? e.id : this.nearestWall(g.x, g.z)?.id;
      if (structureId === undefined) {
        this.toast('Pick a wall or gate segment');
        return;
      }
    }
    await this.cmd({ t: 'castAbility', ability: a, point: { x: g.x, z: g.z }, structureId });
  }

  private nearestWall(x: number, z: number): ViewEntity | null {
    let best: ViewEntity | null = null;
    let bd: number = ABILITIES.freezeWall.radius;
    for (const e of this.state.latest.values()) {
      if (!isWallOrGate(e)) continue;
      const d = Math.hypot(e.x - x, e.z - z);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ frame

  /** Per-frame: prune dead selections, ghost, ability ring, route highlight, banners, tunnel. */
  update(now: number): void {
    let pruned = false;
    for (const id of this.selection) {
      if (!this.state.latest.has(id)) {
        this.selection.delete(id);
        pruned = true;
      }
    }
    const live = this.toasts.filter((t) => now - t.at < UI.toastSeconds * 1000);
    if (live.length !== this.toasts.length) {
      this.toasts = live;
      pruned = true;
    }
    for (const [n, ids] of this.groups) {
      const alive = ids.filter((id) => this.state.latest.has(id));
      if (alive.length !== ids.length) this.groups.set(n, alive); // S4: the dead leave the group
    }
    if (pruned) this.changed();
    this.state.prune(now);
    this.r.entities.selected = this.selection;
    const o = this.r.overlays;
    const hud = this.state.hud;
    const playing =
      hud && (hud.phase === 'PREP' || hud.phase === 'BATTLE' || hud.phase === 'OVERTIME');
    if (this.mode.k !== 'none' && !playing) this.cancelMode();
    o.setGhost(this.ghostPieces());
    o.setZones(this.mode.k === 'build' ? placementZones(this.mode.type) : 0);
    o.setFormationGhost(this.formationGhost());
    const m = this.mode;
    if (m.k === 'ability' && this.mouse) {
      const g = this.r.pickGround(this.mouse.x, this.mouse.y);
      const r =
        m.ability === 'fireRain'
          ? ABILITIES.fireRain.radius
          : m.ability === 'freezeWall'
            ? ABILITIES.freezeWall.radius
            : 2;
      o.setAbilityRing(g ? { x: g.x, z: g.z, r } : null);
    } else o.setAbilityRing(null);
    this.updateOrderFeedback(now);
    o.setRoute(null, now);
    o.setBanners(hud && this.side === 'DEF' ? hud.banners : []);
    o.setTunnel(hud?.tunnel ?? null, now);
  }

  /** K1 markers and K2 order lines for this frame. */
  private updateOrderFeedback(now: number): void {
    const o = this.r.overlays;
    const latest = this.state.latest;
    this.tracker.reconcile(latest);
    o.setMarkers(this.markers.active(now), now);
    const units: LineUnit[] = [];
    const add = (e: ViewEntity | undefined): void => {
      if (e && e.side === this.side && (e.kind === 'Unit' || e.kind === 'Hero') && e.ord)
        units.push(e);
    };
    if (this.shiftHeld) for (const e of latest.values()) add(e);
    else for (const id of this.selection) add(latest.get(id));
    const pos = (id: number): Vec2 | null => {
      const t = latest.get(id);
      return t ? { x: t.x, z: t.z } : null;
    };
    // The group-centre rule counts the selection, so a Shift view of everything still groups.
    o.setOrderLines(buildOrderLines(units, this.tracker, pos));
  }

  dispose(): void {
    for (const f of this.off) f();
  }
}

function isWallOrGate(e: ViewEntity): boolean {
  return (
    e.kind === 'Structure' &&
    e.side === 'DEF' &&
    [
      'map_wall',
      'map_wall_weak',
      'map_gate',
      'map_inner_wall',
      'map_inner_gate',
      'woodWall',
      'stoneWall',
      'gate',
    ].includes(e.type)
  );
}

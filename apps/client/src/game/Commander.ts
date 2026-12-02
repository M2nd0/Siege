/**
 * Commander-mode interaction (TECH_PLAN §11.4, P7-1..P7-3): selection (LMB click, LMB box,
 * Shift adds, control groups, Q / double-click same type), orders (LMB ground = move, LMB enemy
 * = attack, A+LMB attack-move, S stop, H hold), the DEF build ghost (R rotates, wall drag-line,
 * Shift keeps placing, RMB / Esc cancels). MMB/RMB drags move the camera (`commanderInput.ts`).
 * ATT ability targeting and the wave target picker. React panels call the action methods;
 * the HUD reads the public fields.
 */
import { keyOf } from '../settings/keys';
import {
  ABILITIES,
  BUILT_STRUCTURE_TYPES,
  GLOBAL,
  STRUCTURE_STATS,
  UI,
  UNIT_STATS,
  WAVES,
  anchorForPoint,
  rectOfBuilt,
  staticPlacement,
  wallLine,
  type AbilityId,
  type AttUnitType,
  type BuiltMap,
  type BuiltStructureType,
  type Command,
  type CommandResult,
  type DefGuardType,
  type EntityId,
  type Rect,
  type RouteId,
  type UpgradeId,
  type ViewEntity,
  type WaveTarget,
  type WaveTemplate,
} from '@siege/shared';
import type { GameRenderer, GroundPick } from '../render/GameRenderer';
import type { GhostPiece } from '../render/overlays';
import type { MatchState } from './MatchState';
import { boxResult, leftClickAction, sameTypeIds, type ClickTarget } from '../input/mapping';
import { boxSelect, nearestOnScreen, type Pickable, type ScreenRect } from './selection';

export type Mode =
  | { k: 'none' }
  | { k: 'attackMove' }
  | { k: 'build'; type: BuiltStructureType; rot: number; moveId: EntityId | null }
  | { k: 'ability'; ability: AbilityId }
  | { k: 'pickTarget' };

export interface Toast {
  id: number;
  text: string;
  at: number;
}

const WALL_TYPES: readonly BuiltStructureType[] = ['woodWall', 'stoneWall'];
const BUILT_TYPES = new Set<string>(BUILT_STRUCTURE_TYPES);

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
  units: 'Units are in the way',
  cooldown: 'On cooldown',
  pop_limit: 'Army limit reached',
  wave_too_large: `A wave has at most ${GLOBAL.maxWaveSize} units`,
  tunnel_needs_sapper: 'A tunnel wave needs a sapper',
  empty: 'No idle units to send',
  template: 'Empty template slot',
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
export const reasonText = (r: string): string => REASONS[r] ?? r.replace(/_/g, ' ');

export class Commander {
  selection = new Set<number>();
  groups = new Map<number, number[]>();
  mode: Mode = { k: 'none' };
  /** Box being dragged (CSS px relative to the canvas). */
  box: ScreenRect | null = null;
  attRoute: RouteId = 'R1';
  attTarget: WaveTarget = 'core';
  /** Local copy of the saved templates (TECH_PLAN §5.7, persists for the match). */
  templates: (WaveTemplate | null)[] = Array.from(
    { length: WAVES.templateSlots as number },
    () => null,
  );
  guardSpawn: 'core' | EntityId = 'core';
  menuOpen = false;
  /** Hero mode owns mouse and keys (TECH_PLAN §11.5): the commander ignores them. */
  suspended = false;
  scoreboard = false;
  toasts: Toast[] = [];
  /** Bumped on every UI-visible change. */
  version = 0;

  private down: { x: number; y: number; shift: boolean; ground: GroundPick | null } | null = null;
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
    if (!res.ok) this.toast(reasonText(res.reason));
    return res;
  }

  get side(): 'ATT' | 'DEF' {
    return this.state.side;
  }

  private ent(id: number): ViewEntity | undefined {
    return this.state.latest.get(id);
  }

  /** Own units and the own hero in the selection (order recipients). */
  ownSelectedUnits(): EntityId[] {
    const out: EntityId[] = [];
    for (const id of this.selection) {
      const e = this.ent(id);
      if (e && e.side === this.side && (e.kind === 'Unit' || e.kind === 'Hero')) {
        out.push(id as EntityId);
      }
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

  private pickAt(x: number, y: number): number | null {
    const hit = this.r.pickEntity(x, y);
    if (hit !== null && this.ent(hit)) return hit;
    const { w, h } = this.r.viewSize();
    return nearestOnScreen(this.ownPickables(), this.r.viewProj(), w, h, x, y, UI.pickRadiusPx);
  }

  // ------------------------------------------------------------------ mouse

  private onDown(ev: MouseEvent): void {
    const p = this.local(ev);
    // RMB drag rotates the camera (commanderInput); a right press also cancels a pending mode.
    if (ev.button === 2) {
      if (this.mode.k !== 'none') this.cancelMode();
      return;
    }
    if (ev.button !== 0) return;
    this.down = { ...p, shift: ev.shiftKey, ground: this.r.pickGround(p.x, p.y) };
  }

  private onMove(ev: MouseEvent): void {
    const p = this.local(ev);
    this.mouse = p;
    const d = this.down;
    if (d && this.mode.k === 'none') {
      const far = Math.hypot(p.x - d.x, p.y - d.y) > UI.boxDragPx;
      if (far || this.box) this.set(() => (this.box = { x0: d.x, y0: d.y, x1: p.x, y1: p.y }));
    }
  }

  private onUp(ev: MouseEvent): void {
    if (ev.button !== 0 || !this.down) return;
    const d = this.down;
    this.down = null;
    const p = this.local(ev);
    const m = this.mode;
    if (m.k === 'none') {
      if (this.box) {
        const { w, h } = this.r.viewSize();
        const ids = boxSelect(this.ownPickables(), this.r.viewProj(), w, h, this.box);
        this.box = null;
        this.selection = boxResult(this.unitSelection(), ids, d.shift);
        this.changed();
      } else {
        this.clickSelect(p.x, p.y, d.shift);
      }
      return;
    }
    if (m.k === 'build') void this.buildAt(m, d.ground, this.r.pickGround(p.x, p.y), ev.shiftKey);
    else if (m.k === 'attackMove') void this.attackMoveAt(p.x, p.y);
    else if (m.k === 'ability') void this.castAt(m.ability, p.x, p.y);
    else if (m.k === 'pickTarget') this.pickTargetAt(p.x, p.y);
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

  /** LMB click (no drag): select / Shift-add / move / attack (`input/mapping.ts`). */
  private clickSelect(x: number, y: number, shift: boolean): void {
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
    const action = leftClickAction(target, this.ownSelectedUnits().length > 0, shift);
    switch (action) {
      case 'select':
        this.selection = new Set([e!.id]);
        break;
      case 'add':
        this.selection = boxResult(this.unitSelection(), [e!.id], true);
        break;
      case 'clear':
        this.selection = new Set();
        break;
      case 'move':
      case 'attack':
        this.orderAt(x, y, action === 'attack' ? e!.id : null);
        return;
      case 'none':
        return;
    }
    this.changed();
  }

  /** Q: every own unit on screen whose type is in the current selection (TECH_PLAN §11.4). */
  selectSameType(): void {
    const types = new Set<string>();
    for (const id of this.ownSelectedUnits()) {
      const t = this.ent(id)?.type;
      if (t) types.add(t);
    }
    if (types.size === 0) return;
    const { w, h } = this.r.viewSize();
    const onScreen = boxSelect(this.ownPickables(), this.r.viewProj(), w, h, {
      x0: 0,
      y0: 0,
      x1: w,
      y1: h,
    }).map((id) => ({ id, type: this.ent(id)?.type ?? '' }));
    this.selection = boxResult(this.unitSelection(), sameTypeIds(types, onScreen), true);
    this.changed();
  }

  /** Double-click: every visible own unit of the clicked type (TECH_PLAN §11.4). */
  private onDouble(ev: MouseEvent): void {
    if (this.mode.k !== 'none') return;
    const p = this.local(ev);
    const id = this.pickAt(p.x, p.y);
    const e = id !== null ? this.ent(id) : undefined;
    if (!e || e.side !== this.side || e.kind !== 'Unit') return;
    const { w, h } = this.r.viewSize();
    const onScreen = boxSelect(this.ownPickables(), this.r.viewProj(), w, h, {
      x0: 0,
      y0: 0,
      x1: w,
      y1: h,
    });
    const same = onScreen.filter((i) => this.ent(i)?.type === e.type);
    this.selection = boxResult(this.unitSelection(), same, ev.shiftKey);
    this.changed();
  }

  /** LMB order: attack `targetId` if given, else move to the ground point. */
  private orderAt(x: number, y: number, targetId: number | null): void {
    const units = this.ownSelectedUnits();
    if (units.length === 0) return;
    const target = targetId !== null ? this.ent(targetId) : undefined;
    if (
      target &&
      target.side !== this.side &&
      target.kind !== 'Projectile' &&
      target.kind !== 'AreaEffect'
    ) {
      void this.cmd({ t: 'order', unitIds: units, kind: 'attackTarget', targetId: target.id });
      this.r.overlays.orderMarker(target.x, target.z, false, performance.now());
      return;
    }
    const g = this.r.pickGround(x, y);
    if (!g) return;
    void this.cmd({
      t: 'order',
      unitIds: units,
      kind: 'move',
      point: { x: g.x, z: g.z },
      layer: g.layer,
    });
    this.r.overlays.orderMarker(g.x, g.z, true, performance.now());
  }

  private async attackMoveAt(x: number, y: number): Promise<void> {
    const units = this.ownSelectedUnits();
    const g = this.r.pickGround(x, y);
    this.cancelMode();
    if (!g || units.length === 0) return;
    this.r.overlays.orderMarker(g.x, g.z, false, performance.now());
    await this.cmd({
      t: 'order',
      unitIds: units,
      kind: 'attackMove',
      point: { x: g.x, z: g.z },
      layer: g.layer,
    });
  }

  order(kind: 'stop' | 'hold'): void {
    const units = this.ownSelectedUnits();
    if (units.length > 0) void this.cmd({ t: 'order', unitIds: units, kind });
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
    if (ev.repeat) return;
    const units = this.ownSelectedUnits().length > 0;
    if (ev.code === keyOf('attackMove') && units) this.setMode({ k: 'attackMove' });
    else if (ev.code === keyOf('stop') && units) this.order('stop');
    else if (ev.code === keyOf('hold') && units) this.order('hold');
    else if (ev.code === keyOf('selectSameType') && units) this.selectSameType();
    else if (ev.code === keyOf('rotateBuild') && this.mode.k === 'build') {
      const m = this.mode;
      this.setMode({ ...m, rot: (m.rot + 1) % 4 });
    } else if (/^Digit[1-9]$/.test(ev.code)) {
      const n = Number(ev.code.slice(5));
      if (ev.ctrlKey || ev.metaKey) {
        ev.preventDefault();
        this.groups.set(n, this.ownSelectedUnits());
        this.toast(`Group ${n} set`);
      } else this.selectGroup(n);
    }
  }

  selectGroup(n: number): void {
    const ids = (this.groups.get(n) ?? []).filter((id) => this.ent(id));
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
    this.changed();
  }

  cancelMode(): void {
    this.setMode({ k: 'none' });
    this.r.overlays.setGhost(null);
    this.r.overlays.setAbilityRing(null);
  }

  startBuild(type: BuiltStructureType): void {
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

  startPickTarget(): void {
    this.setMode({ k: 'pickTarget' });
  }

  // ------------------------------------------------------------------ build (DEF)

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
      return wallLine(m.type, from, cur, UI.maxWallPieces);
    }
    return { cells: [anchorForPoint(m.type, cur.x, cur.z, m.rot)], rot: m.rot };
  }

  /** Overlap with visible structures and units (the dynamic part of the §5.2 rule). */
  private overlaps(rect: Rect, layer: 0 | 1, ignore: EntityId | null): boolean {
    for (const e of this.state.latest.values()) {
      if (e.id === ignore || e.layer !== layer) continue;
      if (e.kind === 'Structure') {
        if (!BUILT_TYPES.has(e.type)) continue;
        const r = rectOfBuilt(e.type as BuiltStructureType, e.x, e.z, e.yaw);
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

  buyGuard(type: DefGuardType, count: number): void {
    const spawn = this.guardSpawn;
    if (spawn !== 'core' && !this.ent(spawn)) this.guardSpawn = 'core';
    void this.cmd({ t: 'buyGuard', guardType: type, count, spawn: this.guardSpawn });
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

  /** Tutorial hook: the player picked a route. */
  onRoute: ((r: RouteId) => void) | null = null;

  setRoute(r: RouteId): void {
    this.set(() => (this.attRoute = r));
    this.onRoute?.(r);
  }

  setTarget(t: WaveTarget): void {
    this.set(() => (this.attTarget = t));
  }

  private pickTargetAt(x: number, y: number): void {
    const id = this.r.pickEntity(x, y);
    const e = id !== null ? this.ent(id) : undefined;
    this.cancelMode();
    if (!e || e.kind !== 'Structure' || e.side === this.side) {
      this.toast('Click an enemy structure');
      return;
    }
    this.setTarget({ structureId: e.id as EntityId });
  }

  buyUnits(type: AttUnitType, count: number): void {
    void this.cmd({ t: 'buyUnits', unitType: type, count });
  }

  /** Units the "Send wave" button sends: selected idle units, else the staging group. */
  waveUnits(): EntityId[] {
    const staging = this.state.stagingUnits();
    const ids = new Set<number>(staging.map((u) => u.id));
    const sel = [...this.selection].filter((id) => ids.has(id));
    const pick = sel.length > 0 ? sel : staging.map((u) => u.id);
    return pick.slice(0, GLOBAL.maxWaveSize) as EntityId[];
  }

  sendWave(): void {
    const unitIds = this.waveUnits();
    if (unitIds.length === 0) {
      this.toast(reasonText('empty'));
      return;
    }
    void this.cmd({ t: 'sendWave', unitIds, route: this.attRoute, target: this.attTarget }).then(
      (r) => {
        if (r.ok) this.set(() => (this.selection = new Set()));
      },
    );
  }

  /** Saves the staging composition with the picked route and target into a slot. */
  /** Server copy of the saved templates (welcome, reconnect, after each save). */
  setTemplates(t: (WaveTemplate | null)[]): void {
    this.set(() => {
      this.templates = this.templates.map((_, i) => t[i] ?? null);
    });
  }

  saveTemplate(slot: number): void {
    const units: Partial<Record<AttUnitType, number>> = {};
    for (const id of this.waveUnits()) {
      const t = this.ent(id)?.type as AttUnitType | undefined;
      if (t && t in UNIT_STATS) units[t] = (units[t] ?? 0) + 1;
    }
    if (Object.keys(units).length === 0) {
      this.toast('Stage units first');
      return;
    }
    const template: WaveTemplate = { units, route: this.attRoute, target: this.attTarget };
    void this.cmd({ t: 'saveTemplate', slot, template }).then((r) => {
      if (r.ok) {
        this.templates[slot] = template;
        this.toast(`Template ${slot + 1} saved`);
      }
    });
  }

  /** Sends a template (buys the missing units; TECH_PLAN §5.7). */
  sendTemplate(slot: number): void {
    const tpl = this.templates[slot];
    if (!tpl) {
      this.toast(reasonText('template'));
      return;
    }
    this.set(() => {
      this.attRoute = tpl.route;
      this.attTarget = tpl.target;
    });
    void this.cmd({ t: 'sendWave', templateSlot: slot });
  }

  redirectWave(waveId: number): void {
    void this.cmd({ t: 'redirectWave', waveId, route: this.attRoute, target: this.attTarget });
  }

  cancelWave(waveId: number): void {
    void this.cmd({ t: 'cancelWave', waveId });
  }

  selectWave(unitIds: readonly number[]): void {
    this.selection = new Set(unitIds.filter((id) => this.ent(id)));
    this.focusIds(unitIds);
    this.changed();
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
    if (pruned) this.changed();
    this.state.prune(now);
    this.r.entities.selected = this.selection;
    const o = this.r.overlays;
    const hud = this.state.hud;
    const playing =
      hud && (hud.phase === 'PREP' || hud.phase === 'BATTLE' || hud.phase === 'OVERTIME');
    if (this.mode.k !== 'none' && !playing) this.cancelMode();
    o.setGhost(this.ghostPieces());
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
    o.setRoute(this.side === 'ATT' && playing ? this.attRoute : null, now);
    o.setBanners(hud && this.side === 'DEF' ? hud.banners : []);
    o.setTunnel(hud?.tunnel ?? null, now);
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

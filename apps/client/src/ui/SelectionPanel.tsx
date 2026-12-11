import {
  BUILDINGS,
  BUILT_STRUCTURE_TYPES,
  HERO,
  HERO_CLASSES,
  UI,
  UNIT_STATS,
  WALL_ARCHER_WALLS,
  type AttUnitType,
  type DefGuardType,
  ECONOMY,
  STRUCTURE_STATS,
  UNIT_ROLE,
  ViewFlag,
  type EntityId,
  type StructureType,
  type UnitRole,
  type UnitType,
  type UpgradeId,
  type ViewEntity,
} from '@siege/shared';
import { actionKeyLabel } from '../settings/keys';
import { summarizeStates, isProductionType } from '../game/orders';
import { Icon, iconOf, type IconName } from './Icon';
import { Btn } from './Btn';
import { QueueStrip } from './QueueStrip';
import { unitsOf } from '../game/tech';
import { useGame } from './context';
import { heroTooltip, nameOf } from './names';

const BUILT: readonly string[] = BUILT_STRUCTURE_TYPES;
const MAP_SEGMENTS = ['map_wall', 'map_wall_weak', 'map_gate', 'map_inner_wall', 'map_inner_gate'];

/** Selected entities: unit counts and orders, or a structure with Repair / Upgrade / Sell. */
export function SelectionPanel() {
  const g = useGame();
  const c = g.commander;
  const h = g.state.hud;
  if (!c || !h || c.selection.size === 0) return null;
  const s = c.selectedStructure();
  if (s) {
    const own = s.side === h.side;
    const id = s.id as EntityId;
    const def = h.side === 'DEF' && own;
    const built = BUILT.includes(s.type);
    const prep = h.phase === 'PREP';
    const live = h.phase === 'BATTLE' || h.phase === 'OVERTIME';
    const rubble = (s.flags & ViewFlag.RUBBLE) !== 0;
    const repairing = (s.flags & ViewFlag.REPAIRING) !== 0;
    const st = STRUCTURE_STATS[s.type as StructureType];
    const upgrades =
      built && st ? (Object.entries(st.upgrades) as [UpgradeId, { cost: number }][]) : [];
    // Applied upgrades: the type changed (wood → stone) or maxHp grew (gate reinforcement).
    const applied = (u: UpgradeId): boolean => u === 'reinforce' && s.maxHp > (st?.hp ?? 0);
    // v1.1 §6: destroyed gates are not rebuilt; `rebuild` places a barricade in the gap.
    const gateGap = s.type === 'map_gate' || s.type === 'map_inner_gate';
    const rebuildCost = gateGap ? ECONOMY.barricade.cost : ECONOMY.rebuildWall.cost;
    return (
      <div className="ui-panel hud-selpanel" data-testid="selection-panel">
        <div className="hud-ptitle">
          {nameOf(s.type)} {own ? '' : '(enemy)'}
        </div>
        <div className="ui-muted" data-testid="sel-hp">
          {rubble ? 'Destroyed' : `HP ${Math.ceil(s.hp)} / ${s.maxHp}`}
          {repairing ? ' · repairing' : ''}
        </div>
        {own && isProductionType(s.type) && !rubble && (
          <div className="hud-hint" data-testid="sel-rally">
            Right-click the ground: rally point ({actionKeyLabel('attackMove')} + click: fight
            there)
          </div>
        )}
        {own && s.type === HERO.altar[h.side] && !rubble && s.build === undefined && (
          <>
            <div className="ui-label">
              {h.heroPicks.own
                ? `Hero: ${nameOf(h.heroPicks.own)} (one at a time)`
                : `Recruit a hero — ${HERO.cost} g`}
            </div>
            <div className="hud-grid" data-testid="sel-heroes">
              {HERO_CLASSES.map((hc) => (
                <Btn
                  key={hc}
                  data-testid={`hero-pick-${hc}`}
                  active={h.heroPicks.own === hc}
                  disabled={!(prep || live) || h.heroPicks.own !== null}
                  className={h.heroPicks.own === null && h.gold < HERO.cost ? 'poor' : undefined}
                  title={heroTooltip(hc).join('\n')}
                  onClick={() => void c.cmd({ t: 'pickHero', heroClass: hc })}
                >
                  {nameOf(hc)}
                  <small>{HERO.cost} g</small>
                </Btn>
              ))}
            </div>
          </>
        )}
        {own && isProductionType(s.type) && !rubble && s.build === undefined && (
          <>
            <div className="hud-grid" data-testid="sel-units">
              {unitsOf(s.type).map((u) => (
                <Btn
                  key={u}
                  icon={iconOf(u)}
                  data-testid={`selbuy-${u}`}
                  disabled={!(prep || live)}
                  className={h.gold < UNIT_STATS[u].cost ? 'poor' : undefined}
                  title={`${nameOf(u)} — ${UNIT_STATS[u].cost} g (Shift ×${UI.shiftBuyCount}); without gold it is queued here`}
                  onClick={(e) => {
                    const n = e.shiftKey ? UI.shiftBuyCount : 1;
                    if (h.side === 'ATT') c.buyUnits(u as AttUnitType, n, id);
                    else c.buyGuard(u as DefGuardType, n, id);
                  }}
                >
                  {nameOf(u)}
                  <small>{UNIT_STATS[u].cost} g</small>
                </Btn>
              ))}
            </div>
            <QueueStrip buildingId={id} />
          </>
        )}
        {own && s.build !== undefined && (
          <div className="ui-muted" data-testid="sel-construction">
            Under construction {Math.round(s.build * 100)} %
          </div>
        )}
        {own && s.type in BUILDINGS && !BUILDINGS[s.type as keyof typeof BUILDINGS].start && (
          <div className="ui-row">
            <Btn
              data-testid="sel-sell"
              disabled={!(prep || h.phase === 'BATTLE')}
              title={prep ? 'Refund 100 %' : 'Refund 50 % (not while under attack)'}
              onClick={() => c.sell(id)}
            >
              Sell
            </Btn>
          </div>
        )}
        {def && (
          <div className="ui-row">
            {!rubble && s.hp < s.maxHp && (
              <Btn
                data-testid="sel-repair"
                disabled={!(prep || live)}
                onClick={() => c.repair(id, !repairing)}
              >
                {repairing ? 'Cancel repair' : 'Repair'}
              </Btn>
            )}
            {!rubble && (WALL_ARCHER_WALLS as readonly string[]).includes(s.type) && (
              <Btn
                data-testid="sel-wall-archer"
                disabled={!(prep || live)}
                className={h.gold < UNIT_STATS.wallArcher.cost ? 'poor' : undefined}
                title="One archer per wall segment: immortal, dies only when this wall falls"
                onClick={() => c.buyWallArcher(id)}
              >
                Wall archer <small>{UNIT_STATS.wallArcher.cost} g</small>
              </Btn>
            )}
            {rubble && MAP_SEGMENTS.includes(s.type) && (
              <Btn
                data-testid="sel-rebuild"
                disabled={h.phase === 'OVERTIME'}
                onClick={() => c.rebuild(id)}
              >
                {gateGap ? 'Barricade' : 'Rebuild'} <small>{rebuildCost} g</small>
              </Btn>
            )}
            {upgrades
              .filter(([u]) => !applied(u))
              .map(([u, d]) => (
                <Btn
                  key={u}
                  data-testid={`sel-upgrade-${u}`}
                  disabled={!(prep || h.phase === 'BATTLE')}
                  onClick={() => c.upgrade(id, u)}
                >
                  Upgrade: {u === 'stone' ? 'stone wall' : 'reinforce'} <small>{d.cost} g</small>
                </Btn>
              ))}
            {built && prep && (
              <>
                <Btn data-testid="sel-move" onClick={() => c.startMove(id)}>
                  Move
                </Btn>
                <Btn data-testid="sel-sell" onClick={() => c.sell(id)}>
                  Sell
                </Btn>
              </>
            )}
            {s.type === 'reinforcementGate' && (
              <>
                <Btn
                  data-testid="sel-reinforce"
                  disabled={!live}
                  onClick={() => c.callReinforcements(id)}
                >
                  Call reinforcements
                </Btn>
                <Btn active={c.guardSpawn === id} onClick={() => c.setGuardSpawn(id)}>
                  Guards spawn here
                </Btn>
              </>
            )}
          </div>
        )}
      </div>
    );
  }
  const counts = new Map<string, number>();
  const own: ViewEntity[] = [];
  let enemy = false;
  for (const sid of c.selection) {
    const e = g.state.latest.get(sid);
    if (!e) continue;
    if (e.side !== h.side) enemy = true;
    else if (e.kind === 'Unit' || e.kind === 'Hero') own.push(e);
    counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  }
  const units = c.ownSelectedUnits().length;
  const roles = new Set<UnitRole>();
  for (const e of own) if (e.kind === 'Unit') roles.add(UNIT_ROLE[e.type as UnitType]);
  const active = own.filter((e) => units > 0 && c.ownSelectedUnits().includes(e.id as EntityId));
  const m = c.mode;
  return (
    <div className="ui-panel hud-selpanel" data-testid="selection-panel">
      <div className="hud-ptitle">
        {enemy ? 'Enemy: ' : ''}
        {c.selection.size} selected
      </div>
      <div className="hud-seltypes" data-testid="sel-types">
        {[...counts].map(([t, n]) => (
          <button
            key={t}
            type="button"
            className="hud-seltype"
            data-testid={`sel-type-${t}`}
            title={`${nameOf(t)} — click: only this type, right-click: remove`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => c.narrowToType(t, false)}
            onContextMenu={(e) => {
              e.preventDefault();
              c.narrowToType(t, true);
            }}
          >
            <Icon name={iconOf(t) ?? roleIcon(t)} />
            <span className="hud-seltype-n">{n}</span>
            <span className="hud-seltype-name">{nameOf(t)}</span>
          </button>
        ))}
      </div>
      {own.length > 0 && (
        <div className="ui-muted" data-testid="sel-orders">
          {active.length > 0
            ? summarizeStates(active, (id) => {
                const t = g.state.latest.get(id);
                return t ? nameOf(t.type) : undefined;
              })
            : 'No orders (all roles off)'}
        </div>
      )}
      {roles.size > 1 && (
        <div className="ui-row hud-roles" data-testid="sel-roles">
          {[...roles].sort().map((r) => (
            <Btn
              key={r}
              data-testid={`role-${r}`}
              active={!c.roleOff.has(r)}
              title="Toggle: this role receives orders"
              onClick={() => c.toggleRole(r)}
            >
              {r}
            </Btn>
          ))}
        </div>
      )}
      {units > 0 && (
        <div className="ui-row">
          <Btn
            data-testid="order-attackMove"
            active={m.k === 'attackMove'}
            title="Fight: go there and engage enemies on the way"
            onClick={() => c.setMode({ k: 'attackMove' })}
          >
            Fight ({actionKeyLabel('attackMove')})
          </Btn>
          <Btn
            data-testid="order-patrol"
            active={m.k === 'patrol'}
            title="Patrol between points"
            onClick={() => c.setMode({ k: 'patrol', points: [] })}
          >
            Patrol ({actionKeyLabel('patrol')})
          </Btn>
          <Btn
            data-testid="order-guard"
            active={m.k === 'guard'}
            title="Guard a friendly unit"
            onClick={() => c.setMode({ k: 'guard' })}
          >
            Guard ({actionKeyLabel('guard')})
          </Btn>
          <Btn data-testid="order-stop" onClick={() => c.order('stop')}>
            Stop ({actionKeyLabel('stop')})
          </Btn>
          <Btn data-testid="order-hold" onClick={() => c.order('hold')}>
            Hold ({actionKeyLabel('hold')})
          </Btn>
          <Btn
            data-testid="order-formation"
            title="Formation of the next right-drag line"
            onClick={() => c.cyclePreset()}
          >
            Line: {c.preset} ({actionKeyLabel('formationPreset')})
          </Btn>
        </div>
      )}
      {m.k === 'attackMove' && (
        <div className="hud-hint">Fight: click or right-drag a line — RMB / Esc cancels</div>
      )}
      {m.k === 'patrol' && (
        <div className="hud-hint">
          Patrol: click points (Shift adds more), the last plain click starts it
        </div>
      )}
      {m.k === 'guard' && <div className="hud-hint">Guard: click a friendly unit</div>}
      {m.k === 'none' && units > 0 && (
        <div className="hud-hint">
          Right-click: move or attack · right-drag: line · Shift: queue
        </div>
      )}
    </div>
  );
}

const ROLE_ICON: Record<UnitRole, IconName> = {
  melee: 'sword',
  ranged: 'bow',
  siege: 'ram',
  support: 'priest',
};

/** Icon for a type without its own glyph: the glyph of its role (heroes: sword). */
function roleIcon(type: string): IconName {
  const r = (UNIT_ROLE as Record<string, UnitRole | undefined>)[type];
  return r ? ROLE_ICON[r] : 'sword';
}

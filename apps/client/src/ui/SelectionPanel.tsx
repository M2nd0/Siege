import {
  BUILT_STRUCTURE_TYPES,
  ECONOMY,
  STRUCTURE_STATS,
  ViewFlag,
  type EntityId,
  type StructureType,
  type UpgradeId,
} from '@siege/shared';
import { Btn } from './Btn';
import { useGame } from './context';
import { nameOf } from './names';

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
  let enemy = false;
  for (const sid of c.selection) {
    const e = g.state.latest.get(sid);
    if (!e) continue;
    if (e.side !== h.side) enemy = true;
    counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  }
  const units = c.ownSelectedUnits().length;
  return (
    <div className="ui-panel hud-selpanel" data-testid="selection-panel">
      <div className="hud-ptitle">
        {enemy ? 'Enemy: ' : ''}
        {c.selection.size} selected
      </div>
      <div className="ui-muted">{[...counts].map(([t, n]) => `${n}× ${nameOf(t)}`).join(', ')}</div>
      {units > 0 && (
        <div className="ui-row">
          <Btn
            data-testid="order-attackMove"
            active={c.mode.k === 'attackMove'}
            title="A + LMB"
            onClick={() => c.setMode({ k: 'attackMove' })}
          >
            Attack-move (A)
          </Btn>
          <Btn data-testid="order-stop" title="S" onClick={() => c.order('stop')}>
            Stop (S)
          </Btn>
          <Btn data-testid="order-hold" title="H" onClick={() => c.order('hold')}>
            Hold (H)
          </Btn>
        </div>
      )}
      {c.mode.k === 'attackMove' && (
        <div className="hud-hint">Attack-move: click the ground — RMB cancels</div>
      )}
    </div>
  );
}

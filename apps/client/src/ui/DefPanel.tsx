import {
  BUILT_STRUCTURE_TYPES,
  DEF_GUARD_TYPES,
  STRUCTURE_STATS,
  TRAP_TYPES,
  UI,
  UNIT_STATS,
  type EntityId,
} from '@siege/shared';
import { Btn } from './Btn';
import { useGame } from './context';
import { nameOf } from './names';

const TRAPS: readonly string[] = TRAP_TYPES;

/** Defender build panel (TECH_PLAN §11.4, P7-2): structures, guards, reinforcements. */
export function DefPanel() {
  const g = useGame();
  const c = g.commander;
  const h = g.state.hud;
  if (!c || !h) return null;
  const live = h.phase === 'BATTLE' || h.phase === 'OVERTIME';
  const playing = live || h.phase === 'PREP';
  const mode = c.mode;
  const preview = c.buildPreview();
  const gates = c.reinforcementGates();
  return (
    <div className="panel cmdpanel" data-testid="def-panel">
      <div className="section">
        <div className="label">Build</div>
        <div className="grid">
          {BUILT_STRUCTURE_TYPES.map((t) => {
            const cost = STRUCTURE_STATS[t].cost;
            const blocked = !playing || (h.phase === 'OVERTIME' && !TRAPS.includes(t));
            return (
              <Btn
                key={t}
                data-testid={`build-${t}`}
                active={mode.k === 'build' && mode.type === t && mode.moveId === null}
                disabled={blocked}
                title={`${nameOf(t)} — ${cost} g`}
                onClick={() => c.startBuild(t)}
                className={h.gold < cost ? 'poor' : undefined}
              >
                {nameOf(t)}
                <small>{cost} g</small>
              </Btn>
            );
          })}
        </div>
      </div>
      <div className="section">
        <div className="label">
          Guards → spawn at{' '}
          <select
            data-testid="guard-spawn"
            value={String(c.guardSpawn)}
            onChange={(e) =>
              c.setGuardSpawn(
                e.target.value === 'core' ? 'core' : (Number(e.target.value) as EntityId),
              )
            }
          >
            <option value="core">Core</option>
            {gates.map((gt, i) => (
              <option key={gt.id} value={gt.id}>
                Reinforcement gate {i + 1}
              </option>
            ))}
          </select>
        </div>
        <div className="row">
          {DEF_GUARD_TYPES.map((t) => (
            <Btn
              key={t}
              data-testid={`guard-${t}`}
              disabled={!playing}
              title={`Shift: ×${UI.shiftBuyCount}`}
              onClick={(e) => c.buyGuard(t, e.shiftKey ? UI.shiftBuyCount : 1)}
            >
              {nameOf(t)}
              <small>{UNIT_STATS[t].cost} g</small>
            </Btn>
          ))}
          <Btn
            data-testid="call-reinforcements"
            disabled={!live}
            onClick={() => c.callReinforcements()}
          >
            Call reinforcements
          </Btn>
        </div>
      </div>
      {mode.k === 'build' && (
        <div className="hint" data-testid="build-hint">
          {mode.moveId !== null ? 'Moving' : 'Placing'} {nameOf(mode.type)} — R rotate, Shift+LMB
          repeat, RMB cancel
          {preview && preview.pieces > 1 && (
            <>
              {' '}
              · {preview.valid}/{preview.pieces} pieces, total {preview.cost} g
            </>
          )}
        </div>
      )}
    </div>
  );
}

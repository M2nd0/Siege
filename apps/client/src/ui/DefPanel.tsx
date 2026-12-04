import {
  BUILT_STRUCTURE_TYPES,
  DEF_GUARD_TYPES,
  STRUCTURE_STATS,
  TRAP_TYPES,
  UI,
  UNIT_STATS,
  type EntityId,
} from '@siege/shared';
import { useState } from 'react';
import { Btn } from './Btn';
import { CmdTabs, DEF_BUILD_TAB, DEF_TABS, type DefTab } from './CmdTabs';
import { useGame } from './context';
import { iconOf } from './Icon';
import { BuildTab } from './BuildTab';
import { QueueStrip } from './QueueStrip';
import { lockReason } from '../game/tech';
import { nameOf, structureTooltip, unitTooltip } from './names';
import { QueueRing, newestOf, queueOf } from './QueueRing';
import { useTip } from './Tip';

const TRAPS: readonly string[] = TRAP_TYPES;

/** Defender build panel (TECH_PLAN §11.4, P7-2): structures, guards, reinforcements. */
export function DefPanel() {
  const g = useGame();
  const tip = useTip();
  const [tab, setTab] = useState<DefTab>('Towers');
  const c = g.commander;
  const h = g.state.hud;
  if (!c || !h) return null;
  const live = h.phase === 'BATTLE' || h.phase === 'OVERTIME';
  const playing = live || h.phase === 'PREP';
  const mode = c.mode;
  const preview = c.buildPreview();
  const gates = c.reinforcementGates();
  return (
    <div className="ui-panel hud-cmdpanel" data-testid="def-panel">
      <CmdTabs tabs={DEF_TABS} value={tab} onChange={setTab} />
      {tab === 'Build' ? (
        <BuildTab side="DEF" />
      ) : tab !== 'Guards' ? (
        <div className="ui-section hud-tabbody" data-testid={`tabbody-${tab}`}>
          <div className="ui-label">{tab}</div>
          <div className="hud-grid">
            {BUILT_STRUCTURE_TYPES.filter((t) => DEF_BUILD_TAB[t] === tab).map((t) => {
              const cost = STRUCTURE_STATS[t].cost;
              const lock = lockReason(t, h.tech, nameOf);
              const blocked = !playing || !!lock || (h.phase === 'OVERTIME' && !TRAPS.includes(t));
              return (
                <Btn
                  key={t}
                  icon={lock ? 'lock' : iconOf(t)}
                  data-testid={`build-${t}`}
                  active={mode.k === 'build' && mode.type === t && mode.moveId === null}
                  disabled={blocked}
                  {...tip.bind(nameOf(t), lock ? [lock] : structureTooltip(t))}
                  onClick={() => c.startBuild(t)}
                  className={`${lock ? 'locked ' : ''}${h.gold < cost ? 'poor' : ''}`}
                >
                  {nameOf(t)}
                  <small>{cost} g</small>
                </Btn>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="ui-section hud-tabbody" data-testid="tabbody-Guards">
          <div className="ui-label">
            Spawn at{' '}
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
          <div className="hud-grid">
            {DEF_GUARD_TYPES.map((t) => {
              const lock = t === 'footman' ? null : lockReason(t, h.tech, nameOf);
              return (
                <Btn
                  key={t}
                  icon={lock ? 'lock' : iconOf(t)}
                  data-testid={`guard-${t}`}
                  disabled={!playing || !!lock}
                  className={lock ? 'locked' : undefined}
                  {...tip.bind(
                    nameOf(t),
                    lock
                      ? [lock]
                      : [
                          ...unitTooltip(t),
                          `LMB queue (Shift ×${UI.shiftBuyCount}) · RMB remove one`,
                        ],
                  )}
                  onClick={(e) => c.buyGuard(t, e.shiftKey ? UI.shiftBuyCount : 1)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    const q = newestOf(h.queue, t);
                    if (q) c.cancelQueued(q.buildingId as EntityId | 0, t);
                  }}
                >
                  <QueueRing {...queueOf(h.queue, t)} />
                  {nameOf(t)}
                  <small>{UNIT_STATS[t].cost} g</small>
                </Btn>
              );
            })}
            <Btn
              data-testid="call-reinforcements"
              disabled={!live}
              onClick={() => c.callReinforcements()}
            >
              Call reinforcements
            </Btn>
          </div>
          <QueueStrip />
        </div>
      )}
      {tip.node}
      {mode.k === 'build' && (
        <div className="hud-hint" data-testid="build-hint">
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

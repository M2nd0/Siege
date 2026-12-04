import {
  ABILITIES,
  ATT_UNIT_TYPES,
  UI,
  UNIT_STATS,
  type AttUnitType,
  type EntityId,
} from '@siege/shared';
import { useState } from 'react';
import { ATT_TABS, ATT_UNIT_TAB, CmdTabs, type AttTab } from './CmdTabs';
import { Btn } from './Btn';
import { useGame } from './context';
import { iconOf } from './Icon';
import { BuildTab } from './BuildTab';
import { QueueStrip } from './QueueStrip';
import { isLocked, lockReason } from '../game/tech';
import { nameOf, unitTooltip } from './names';
import { QueueRing, newestOf, queueOf } from './QueueRing';
import { useTip } from './Tip';

/** Attacker panel (TECH_PLAN §11.4, P7-3). */
export function AttPanel() {
  const g = useGame();
  const tip = useTip();
  const [tab, setTab] = useState<AttTab>('War Camp');
  const c = g.commander;
  const h = g.state.hud;
  if (!c || !h) return null;
  const live = h.phase === 'BATTLE' || h.phase === 'OVERTIME';
  const playing = live || h.phase === 'PREP';
  const staging = g.state.stagingUnits();
  const staged = new Map<AttUnitType, number>();
  for (const u of staging)
    staged.set(u.type as AttUnitType, (staged.get(u.type as AttUnitType) ?? 0) + 1);
  return (
    <div className="ui-panel hud-cmdpanel" data-testid="att-panel">
      <CmdTabs tabs={ATT_TABS} value={tab} onChange={setTab} />
      <div className="hud-cmdbody">
        <div className="ui-section hud-tabbody" data-testid={`tabbody-${tab}`}>
          {tab === 'Build' ? (
            <BuildTab side="ATT" />
          ) : tab !== 'Abilities' ? (
            <>
              <div className="ui-label">{tab} · produced at the building</div>
              <div className="hud-grid">
                {ATT_UNIT_TYPES.filter((u) => u !== 'troll' && ATT_UNIT_TAB[u] === tab).map((u) => {
                  const lock = lockReason(u, h.tech, nameOf);
                  return (
                    <Btn
                      key={u}
                      icon={lock ? 'lock' : iconOf(u)}
                      data-testid={`buy-${u}`}
                      disabled={!playing || !!lock}
                      {...tip.bind(
                        nameOf(u),
                        lock
                          ? [lock]
                          : [
                              ...unitTooltip(u),
                              `LMB queue (Shift ×${UI.shiftBuyCount}) · RMB remove one`,
                            ],
                      )}
                      className={`${lock ? 'locked ' : ''}${h.gold < UNIT_STATS[u].cost ? 'poor' : ''}`}
                      onClick={(e) => c.buyUnits(u, e.shiftKey ? UI.shiftBuyCount : 1)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        const q = newestOf(h.queue, u);
                        if (q) c.cancelQueued(q.buildingId as EntityId | 0, u);
                      }}
                    >
                      <QueueRing {...queueOf(h.queue, u)} />
                      {nameOf(u)}
                      <small>
                        {UNIT_STATS[u].cost} g{staged.get(u) ? ` · ${staged.get(u)}` : ''}
                      </small>
                    </Btn>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="ui-label">Abilities</div>
              <div className="hud-grid">
                {h.abilities?.loadout.map((a, i) => {
                  const ready = h.abilities!.readyIn[i] ?? 0;
                  return (
                    <Btn
                      key={a}
                      icon={iconOf(a)}
                      data-testid={`ability-${a}`}
                      disabled={!live || ready > 0 || isLocked(a, h.tech)}
                      active={c.mode.k === 'ability' && c.mode.ability === a}
                      onClick={() => c.startAbility(a)}
                      {...tip.bind(nameOf(a), [
                        lockReason(a, h.tech, nameOf) ??
                          `${ABILITIES[a].cost} g · cooldown ${ABILITIES[a].cooldown} s`,
                      ])}
                    >
                      {nameOf(a)}
                      <small>
                        {ready > 0 ? `${Math.ceil(ready)} s` : `${ABILITIES[a].cost} g`}
                      </small>
                    </Btn>
                  );
                })}
              </div>
            </>
          )}
        </div>
        <div className="ui-section hud-wavebox" data-testid="att-orders-hint">
          <QueueStrip />
          <div className="ui-label">Orders</div>
          <div className="hud-hint-text">
            Select units, then right-click the ground to move or an enemy to attack; right-drag
            draws a line formation, Shift queues. Ladder bearers sent to an outer wall build a
            ladder; sappers sent to the tunnel entrance dig.
          </div>
        </div>
      </div>
      {tip.node}
      {c.mode.k === 'build' && (
        <div className="hud-hint" data-testid="build-hint">
          Placing {nameOf(c.mode.type)} — R rotate, Shift+LMB repeat, RMB cancel (green = allowed
          zone)
        </div>
      )}
      {c.mode.k === 'ability' && (
        <div className="hud-hint">
          {nameOf(c.mode.ability)}: click the target{' '}
          {c.mode.ability === 'freezeWall' ? 'wall segment' : 'point'} — RMB cancels
        </div>
      )}
    </div>
  );
}

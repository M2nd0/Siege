import {
  ABILITIES,
  ATT_UNIT_TYPES,
  GLOBAL,
  ROUTE_IDS,
  UI,
  UNIT_STATS,
  type AttUnitType,
  type WaveTarget,
} from '@siege/shared';
import { useState } from 'react';
import { routeName } from '../game/MatchState';
import { ATT_TABS, ATT_UNIT_TAB, CmdTabs, type AttTab } from './CmdTabs';
import { Btn } from './Btn';
import { useGame } from './context';
import { iconOf } from './Icon';
import { nameOf } from './names';

/** Cooldown ring around the "Send wave" button (fraction 0..1 remaining). */
function Ring({ frac }: { frac: number }) {
  const r = 15;
  const len = 2 * Math.PI * r;
  return (
    <svg className="hud-ring" width="36" height="36" viewBox="0 0 36 36" data-testid="send-ring">
      <circle cx="18" cy="18" r={r} className="hud-ring-bg" />
      <circle
        cx="18"
        cy="18"
        r={r}
        className="hud-ring-fg"
        strokeDasharray={len}
        strokeDashoffset={len * (1 - frac)}
        transform="rotate(-90 18 18)"
      />
    </svg>
  );
}

function targetLabel(t: WaveTarget): string {
  return typeof t === 'string' ? nameOf(t) : `Structure #${t.structureId}`;
}

/** Attacker panel (TECH_PLAN §11.4, P7-3). */
export function AttPanel() {
  const g = useGame();
  const [tab, setTab] = useState<AttTab>('Infantry');
  const c = g.commander;
  const h = g.state.hud;
  if (!c || !h) return null;
  const live = h.phase === 'BATTLE' || h.phase === 'OVERTIME';
  const playing = live || h.phase === 'PREP';
  const staging = g.state.stagingUnits();
  const staged = new Map<AttUnitType, number>();
  for (const u of staging)
    staged.set(u.type as AttUnitType, (staged.get(u.type as AttUnitType) ?? 0) + 1);
  const cd = h.waveCooldown;
  const toSend = c.waveUnits().length;
  const t = c.attTarget;
  return (
    <div className="ui-panel hud-cmdpanel" data-testid="att-panel">
      <CmdTabs tabs={ATT_TABS} value={tab} onChange={setTab} />
      <div className="hud-cmdbody">
        <div className="ui-section hud-tabbody" data-testid={`tabbody-${tab}`}>
          {tab !== 'Abilities' ? (
            <>
              <div className="ui-label">{tab} · staged in the deploy zone</div>
              <div className="hud-grid">
                {ATT_UNIT_TYPES.filter((u) => u !== 'troll' && ATT_UNIT_TAB[u] === tab).map((u) => (
                  <Btn
                    key={u}
                    icon={iconOf(u)}
                    data-testid={`buy-${u}`}
                    disabled={!playing}
                    title={`${nameOf(u)} — ${UNIT_STATS[u].cost} g (Shift ×${UI.shiftBuyCount})`}
                    className={h.gold < UNIT_STATS[u].cost ? 'poor' : undefined}
                    onClick={(e) => c.buyUnits(u, e.shiftKey ? UI.shiftBuyCount : 1)}
                  >
                    {nameOf(u)}
                    <small>
                      {UNIT_STATS[u].cost} g{staged.get(u) ? ` · ${staged.get(u)}` : ''}
                    </small>
                  </Btn>
                ))}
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
                      disabled={!live || ready > 0}
                      active={c.mode.k === 'ability' && c.mode.ability === a}
                      onClick={() => c.startAbility(a)}
                      title={`${nameOf(a)} — ${ABILITIES[a].cost} g`}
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
        <div className="ui-section hud-wavebox">
          <div className="ui-label">Route</div>
          <div className="hud-btnrow">
            {ROUTE_IDS.map((r) => (
              <Btn
                key={r}
                data-testid={`route-${r}`}
                title={routeName(r)}
                active={c.attRoute === r}
                onClick={() => c.setRoute(r)}
              >
                {r}
              </Btn>
            ))}
          </div>
          <div className="ui-label" title={targetLabel(t)}>
            Target
          </div>
          <div className="hud-btnrow">
            <Btn
              data-testid="target-core"
              active={t === 'core'}
              onClick={() => c.setTarget('core')}
            >
              Core
            </Btn>
            <Btn
              data-testid="target-nearest"
              title="Nearest structure"
              active={t === 'nearest_structure'}
              onClick={() => c.setTarget('nearest_structure')}
            >
              Nearest
            </Btn>
            <Btn
              data-testid="target-click"
              title="Click an enemy structure"
              active={c.mode.k === 'pickTarget' || typeof t === 'object'}
              onClick={() => c.startPickTarget()}
            >
              Pick
            </Btn>
          </div>
          <div className="ui-label">Templates · Shift saves</div>
          <div className="hud-btnrow">
            {c.templates.map((tpl, i) => (
              <Btn
                key={i}
                data-testid={`tpl-send-${i + 1}`}
                className="hud-tpl"
                active={!!tpl}
                title={
                  (tpl ? templateText(tpl.units) + ` · ${tpl.route}` : 'Empty') +
                  ' — click: send, Shift+click: save staged units'
                }
                onClick={(e) => (e.shiftKey ? c.saveTemplate(i) : live && tpl && c.sendTemplate(i))}
              >
                {i + 1}
              </Btn>
            ))}
          </div>
          <Btn
            data-testid="send-wave"
            className="hud-send"
            disabled={!live || cd > 0}
            onClick={() => c.sendWave()}
          >
            <Ring frac={Math.min(1, cd / GLOBAL.waveSendCooldown)} />
            Send wave ({toSend})
          </Btn>
        </div>
      </div>
      {h.waves.length > 0 && (
        <div className="ui-section">
          <div className="ui-label">Active waves</div>
          <div className="hud-waves" data-testid="wave-list">
            {h.waves.map((w) => (
              <div key={w.id} className="hud-wave" data-testid={`wave-${w.id}`}>
                <span className="hud-wname" onClick={() => c.selectWave(w.unitIds)}>
                  #{w.id} {w.route} · {w.unitIds.length}
                  {w.paused ? ' (paused)' : ''}
                </span>
                <Btn
                  data-testid={`redirect-${w.id}`}
                  title="Use the picked route and target"
                  onClick={() => c.redirectWave(w.id)}
                >
                  Redirect
                </Btn>
                <Btn data-testid={`cancel-${w.id}`} onClick={() => c.cancelWave(w.id)}>
                  Cancel
                </Btn>
              </div>
            ))}
          </div>
        </div>
      )}
      {c.mode.k === 'pickTarget' && (
        <div className="hud-hint">Click an enemy structure — RMB cancels</div>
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

function templateText(units: Partial<Record<AttUnitType, number>>): string {
  return Object.entries(units)
    .map(([k, n]) => `${n}× ${nameOf(k)}`)
    .join(', ');
}

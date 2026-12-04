import type { CSSProperties } from 'react';
import { GLOBAL, UI } from '@siege/shared';
import { useGame } from './context';
import { Icon, iconOf } from './Icon';
import { fmtTime, nameOf } from './names';

const QUARTERS = ['0–25 %', '25–50 %', '50–75 %', '75–100 %'];

/** Top bar (TECH_PLAN §11.4): gold, income, core HP with the 25 % mark, phase timer, score,
 * round, roles and the enemy-spent quarter. */
export function TopBar() {
  const g = useGame();
  const h = g.state.hud;
  if (!h) {
    return (
      <div className="hud-topbar" data-testid="topbar">
        <span data-testid="match-connecting">Connecting…</span>
      </div>
    );
  }
  const corePct = Math.max(0, Math.min(1, h.coreHp / h.coreMaxHp));
  const enemy = h.me === 0 ? 1 : 0;
  return (
    <div className="hud-topbar" data-testid="topbar">
      <span className="hud-gold" data-testid="gold" title="Gold">
        {h.gold} g
      </span>
      <span className="ui-muted" data-testid="income">
        +{Number.isInteger(h.income) ? h.income : h.income.toFixed(1)}/s
      </span>
      <span className="ui-muted" data-testid="queued" title="Queued purchases">
        Queued: {h.queue.length}
      </span>
      <span className="hud-tech" data-testid="tech-row" title="Finished buildings">
        {h.tech.map((t) => (
          <span key={t} className="hud-techicon" data-testid={`tech-${t}`} title={nameOf(t)}>
            {iconOf(t) && <Icon name={iconOf(t)!} />}
          </span>
        ))}
      </span>
      <span className="hud-core" title="Heart of the Castle">
        Core
        <span className="hud-corebar" data-testid="core-bar">
          <span className="hud-corefill" style={{ width: `${corePct * 100}%` }} />
          <span
            className="hud-coremark"
            style={{ left: `${GLOBAL.overtimeCoreThreshold * 100}%` }}
          />
        </span>
      </span>
      <span className="hud-phase">
        <span data-testid="match-phase">{h.phase}</span>{' '}
        <span data-testid="phase-timer">{fmtTime(h.phaseTimeLeft)}</span>
      </span>
      <span data-testid="score">
        You {h.score[h.me]} : {h.score[enemy]} Enemy
      </span>
      <span data-testid="round">
        Round {h.round}/{GLOBAL.maxRounds}
      </span>
      <span data-testid="match-side" className={h.side === 'ATT' ? 'hud-role att' : 'hud-role def'}>
        {h.side === 'ATT' ? 'Attacker' : 'Defender'}
      </span>
      <span className="ui-muted" data-testid="enemy-spent">
        Enemy has spent: {QUARTERS[h.enemySpentQuarter]}
      </span>
    </div>
  );
}

/** Announcements (TECH_PLAN §11.4) and error toasts. */
export function Announcements() {
  const g = useGame();
  // Expired entries are pruned every frame (MatchState.prune, Commander.update).
  const list = g.state.announcements;
  const toasts = g.commander?.toasts ?? [];
  return (
    <>
      <div className="hud-announce" data-testid="announcements">
        {list.map((a) => (
          <div
            key={a.id}
            className={`hud-ann ${a.tone}`}
            style={{ '--life': UI.announceSeconds } as CSSProperties}
          >
            {a.text}
          </div>
        ))}
      </div>
      <div className="hud-toasts" data-testid="toasts">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="hud-toast"
            style={{ '--life': UI.toastSeconds } as CSSProperties}
          >
            {t.text}
          </div>
        ))}
      </div>
    </>
  );
}

import { GLOBAL } from '@siege/shared';
import { useGame } from './context';
import { fmtTime } from './names';

const QUARTERS = ['0–25 %', '25–50 %', '50–75 %', '75–100 %'];

/** Top bar (TECH_PLAN §11.4): gold, income, core HP with the 25 % mark, phase timer, score,
 * round, roles and the enemy-spent quarter. */
export function TopBar() {
  const g = useGame();
  const h = g.state.hud;
  if (!h) {
    return (
      <div className="topbar" data-testid="topbar">
        <span data-testid="match-connecting">Connecting…</span>
      </div>
    );
  }
  const corePct = Math.max(0, Math.min(1, h.coreHp / h.coreMaxHp));
  const enemy = h.me === 0 ? 1 : 0;
  return (
    <div className="topbar" data-testid="topbar">
      <span className="gold" data-testid="gold" title="Gold">
        {h.gold} g
      </span>
      <span className="muted" data-testid="income">
        +{h.income}/s
      </span>
      <span className="core" title="Heart of the Castle">
        Core
        <span className="corebar" data-testid="core-bar">
          <span className="corefill" style={{ width: `${corePct * 100}%` }} />
          <span className="coremark" style={{ left: `${GLOBAL.overtimeCoreThreshold * 100}%` }} />
        </span>
      </span>
      <span className="phase">
        <span data-testid="match-phase">{h.phase}</span>{' '}
        <span data-testid="phase-timer">{fmtTime(h.phaseTimeLeft)}</span>
      </span>
      <span data-testid="score">
        You {h.score[h.me]} : {h.score[enemy]} Enemy
      </span>
      <span data-testid="round">
        Round {h.round}/{GLOBAL.maxRounds}
      </span>
      <span data-testid="match-side" className={h.side === 'ATT' ? 'role att' : 'role def'}>
        {h.side === 'ATT' ? 'Attacker' : 'Defender'}
      </span>
      <span className="muted" data-testid="enemy-spent">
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
      <div className="announce" data-testid="announcements">
        {list.map((a) => (
          <div key={a.id} className={`ann ${a.tone}`}>
            {a.text}
          </div>
        ))}
      </div>
      <div className="toasts" data-testid="toasts">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>
    </>
  );
}

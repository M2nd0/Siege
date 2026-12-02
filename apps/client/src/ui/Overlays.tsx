import { useEffect, useState } from 'react';
import { CATALOG_BY_ID, levelFromXp } from '@siege/shared/catalog';
import {
  ABILITIES,
  ABILITY_IDS,
  GLOBAL,
  HERO_CLASSES,
  type AbilityId,
  type PlayerIdx,
} from '@siege/shared';
import { Btn } from './Btn';
import { ErrorModal, kindOfCode } from './ErrorScreens';
import { REMATCH } from '@siege/shared';
import { createBotMatch, rematchRoom } from '../net/api';
import { useGame } from './context';
import { fmtTime, heroTooltip, nameOf } from './names';

/**
 * PREP overlay (TECH_PLAN §11.4, P7-5): hero pick strip with tooltips (the enemy pick stays hidden
 * until COUNTDOWN), the ATT ability loadout picker, the Ready button and the countdown.
 */
export function PrepOverlay() {
  const g = useGame();
  const c = g.commander;
  const h = g.state.hud;
  const [hover, setHover] = useState<string | null>(null);
  if (!c || !h || (h.phase !== 'PREP' && h.phase !== 'COUNTDOWN')) return null;
  const prep = h.phase === 'PREP';
  const enemyIdx: PlayerIdx = h.me === 0 ? 1 : 0;
  const loadout = h.abilities?.loadout ?? [...ABILITIES.defaultLoadout];
  const toggleAbility = (a: AbilityId) => {
    let next = loadout.includes(a) ? loadout.filter((x) => x !== a) : [...loadout, a];
    if (next.length > ABILITIES.loadoutSize) next = next.slice(-ABILITIES.loadoutSize);
    if (next.length === ABILITIES.loadoutSize)
      void c.cmd({ t: 'pickAbilities', a: next[0]!, b: next[1]! });
    else c.toast(`Pick ${ABILITIES.loadoutSize} abilities`);
  };
  return (
    <div className="hud-prep" data-testid="prep-overlay">
      <div className="hud-prep-head">
        {prep ? 'Preparation' : 'Battle begins in'}{' '}
        <span className="ui-big" data-testid="prep-timer">
          {prep ? fmtTime(h.phaseTimeLeft) : Math.ceil(h.phaseTimeLeft)}
        </span>
      </div>
      <div className="ui-row center">
        {HERO_CLASSES.map((hc) => (
          <Btn
            key={hc}
            data-testid={`hero-pick-${hc}`}
            className="hud-herobtn"
            active={h.heroPicks.own === hc}
            disabled={!prep}
            onMouseEnter={() => setHover(hc)}
            onMouseLeave={() => setHover(null)}
            onClick={() => void c.cmd({ t: 'pickHero', heroClass: hc })}
          >
            {nameOf(hc)}
          </Btn>
        ))}
      </div>
      {hover && (
        <div className="hud-tooltip" data-testid="hero-tooltip">
          {heroTooltip(hover as (typeof HERO_CLASSES)[number]).map((l) => (
            <div key={l}>{l}</div>
          ))}
        </div>
      )}
      <div className="ui-muted" data-testid="enemy-hero">
        Enemy hero:{' '}
        {h.heroPicks.enemy ? nameOf(h.heroPicks.enemy) : prep ? 'hidden until the countdown' : '—'}
      </div>
      {h.side === 'ATT' && (
        <div className="ui-row center" data-testid="loadout">
          <span className="ui-muted">Abilities ({ABILITIES.loadoutSize}):</span>
          {ABILITY_IDS.map((a) => (
            <Btn
              key={a}
              data-testid={`loadout-${a}`}
              active={loadout.includes(a)}
              disabled={!prep}
              onClick={() => toggleAbility(a)}
              title={`${ABILITIES[a].cost} g, cooldown ${ABILITIES[a].cooldown} s`}
            >
              {nameOf(a)}
            </Btn>
          ))}
        </div>
      )}
      {prep && (
        <div className="ui-row center">
          <Btn
            data-testid="ready-btn"
            className="primary"
            active={h.ready[h.me]}
            disabled={h.ready[h.me]}
            onClick={() => void c.cmd({ t: 'ready' })}
          >
            {h.ready[h.me] ? 'Ready ✓' : 'Ready'}
          </Btn>
          <span className="ui-muted">
            {h.ready[enemyIdx] ? 'Opponent is ready' : 'Opponent preparing…'}
          </span>
        </div>
      )}
    </div>
  );
}

const REASON: Record<string, string> = {
  core: 'the core was destroyed',
  time: 'the defenders held until the time ran out',
  surrender: 'surrender',
  score: 'two-round lead',
  rounds: 'after five rounds',
  tiebreak: 'tie-break (core damage)',
  disconnect: 'disconnect',
  aborted: 'aborted',
};

/** ROUND_END overlay: result, score, next roles. */
export function RoundEndOverlay() {
  const g = useGame();
  const h = g.state.hud;
  const re = g.state.roundEnd;
  if (!h || h.phase !== 'ROUND_END' || !re || g.state.matchEnd) return null;
  const won = re.winner === h.me;
  const enemy = h.me === 0 ? 1 : 0;
  const next = h.side === 'ATT' ? 'defend' : 'attack';
  return (
    <div className="ui-modal" data-testid="round-end">
      <div className={`ui-result ${won ? 'good' : 'bad'}`}>
        Round {re.round}: {won ? 'won' : 'lost'}
      </div>
      <div className="ui-muted">Reason: {REASON[re.reason] ?? re.reason}</div>
      <div className="ui-big" data-testid="round-end-score">
        {h.score[h.me]} : {h.score[enemy]}
      </div>
      {h.round < GLOBAL.maxRounds && (
        <div>
          Next round in {Math.ceil(h.phaseTimeLeft)} s — you {next}.
        </div>
      )}
    </div>
  );
}

/** MATCH_END overlay (ELO and XP come from the server's result persistence). */
export function MatchEndOverlay() {
  const g = useGame();
  const h = g.state.hud;
  const m = g.state.matchEnd;
  if (!m || !h || g.tutorial) return null;
  const won = m.winner === h.me;
  const enemy = h.me === 0 ? 1 : 0;
  return (
    <div className="ui-modal wide" data-testid="match-end">
      <div className={`ui-result ${won ? 'good' : 'bad'}`}>
        {m.winner === null ? 'Match aborted' : won ? 'Victory' : 'Defeat'}
      </div>
      <div className="ui-muted">{REASON[m.reason] ?? m.reason}</div>
      <div className="ui-big">
        {m.score[h.me]} : {m.score[enemy]}
      </div>
      <table className="ui-table">
        <thead>
          <tr>
            <th>Round</th>
            <th>You</th>
            <th>Winner</th>
            <th>Reason</th>
          </tr>
        </thead>
        <tbody>
          {g.state.roundLog.map((r) => (
            <tr key={r.round}>
              <td>{r.round}</td>
              <td>{roleIn(r.round, h.side, h.round)}</td>
              <td>{r.winner === h.me ? 'You' : 'Enemy'}</td>
              <td>{REASON[r.reason] ?? r.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ui-row center ui-muted">
        <span data-testid="elo">
          {m.elo
            ? `ELO: ${m.elo[0]} → ${m.elo[1]} (${(m.eloDelta ?? 0) >= 0 ? '+' : ''}${m.eloDelta ?? 0})`
            : 'ELO: unranked'}
        </span>
        <span data-testid="xp">XP: +{m.xpGained}</span>
      </div>
      <MatchProgressView m={m} />
      <div className="ui-row center">
        <RematchButton />
        {!g.rematchBot && !g.roomCode && !g.isOnline && (
          <Btn
            className="primary"
            data-testid="play-again"
            onClick={() => window.location.reload()}
          >
            Play again
          </Btn>
        )}
        <Btn data-testid="main-menu" onClick={() => (window.location.href = '/')}>
          Main menu
        </Btn>
      </div>
    </div>
  );
}

/** XP bar, level-up, new unlocks and daily challenges after a match (logged-in players). */
function MatchProgressView({
  m,
}: {
  m: NonNullable<ReturnType<typeof useGame>['state']['matchEnd']>;
}) {
  const p = m.progress;
  const after = levelFromXp(p?.xpTotal ?? 0);
  const before = levelFromXp(Math.max(0, (p?.xpTotal ?? 0) - m.xpGained));
  const leveled = (p?.level ?? 1) > (p?.levelBefore ?? 1);
  // The bar starts at the old position (0 after a level-up) and animates to the new one.
  const [pct, setPct] = useState(leveled ? 0 : (100 * before.into) / before.need);
  useEffect(() => {
    const t = setTimeout(() => setPct((100 * after.into) / after.need), 150);
    return () => clearTimeout(t);
  }, [after.into, after.need]);
  if (!p) return null;
  const done = p.challenges.filter((c) => c.completed);
  return (
    <div className="profile-progress" data-testid="match-progress">
      <div className="ui-muted">
        Level {p.levelBefore}
        {p.level > p.levelBefore ? ` → ${p.level}` : ''} · {p.baseXp} XP match
        {p.challengeXp > 0 ? ` + ${p.challengeXp} XP challenges` : ''}
      </div>
      <div className="profile-xpbar" data-testid="match-xpbar">
        <div className="profile-xpfill" style={{ width: `${pct}%` }} />
        <span>
          {after.into} / {after.need}
        </span>
      </div>
      {m.unlocks.length > 0 && (
        <div data-testid="new-unlocks">
          New: {m.unlocks.map((id) => CATALOG_BY_ID.get(id)?.name ?? id).join(', ')}
        </div>
      )}
      {done.length > 0 && (
        <div className="ui-muted">
          Challenge completed: {done.map((c) => c.description).join(' · ')}
        </div>
      )}
    </div>
  );
}

/** The player's role in `round`, given the current round's role (roles swap every round). */
function roleIn(round: number, side: 'ATT' | 'DEF', current: number): string {
  const same = (round - current) % 2 === 0;
  const s = same ? side : side === 'ATT' ? 'DEF' : 'ATT';
  return s === 'ATT' ? 'Attacker' : 'Defender';
}

/** Esc menu with surrender options (TECH_PLAN §5.12, P7-6). */
export function EscMenu() {
  const g = useGame();
  const c = g.commander;
  const h = g.state.hud;
  const [confirm, setConfirm] = useState<'round' | 'match' | null>(null);
  if (!c || !h || !c.menuOpen) return null;
  const close = () => {
    setConfirm(null);
    c.setMenu(false);
  };
  const canRound = h.phase === 'BATTLE' || h.phase === 'OVERTIME';
  const canMatch = h.round >= 2 && h.phase !== 'MATCH_END';
  const go = async (what: 'round' | 'match') => {
    const r = await c.cmd(what === 'round' ? { t: 'surrenderRound' } : { t: 'surrenderMatch' });
    if (r.ok) close();
    else setConfirm(null);
  };
  return (
    <div className="ui-modal-back" data-testid="esc-menu">
      <div className="ui-modal">
        {confirm ? (
          <>
            <div className="ui-result bad">
              {confirm === 'round' ? 'Surrender this round?' : 'Surrender the whole match?'}
            </div>
            <div className="ui-muted">
              {confirm === 'round'
                ? 'The opponent wins the round.'
                : 'The opponent wins the match.'}
            </div>
            <div className="ui-row center">
              <Btn className="danger" data-testid="confirm-yes" onClick={() => void go(confirm)}>
                Surrender
              </Btn>
              <Btn data-testid="confirm-no" onClick={() => setConfirm(null)}>
                Back
              </Btn>
            </div>
          </>
        ) : (
          <>
            <div className="ui-result">Menu</div>
            <Btn data-testid="menu-resume" onClick={close}>
              Resume
            </Btn>
            <Btn
              data-testid="surrender-round"
              disabled={!canRound}
              title={canRound ? '' : 'Only during the battle'}
              onClick={() => setConfirm('round')}
            >
              Surrender round
            </Btn>
            <Btn
              data-testid="surrender-match"
              disabled={!canMatch}
              title={canMatch ? '' : 'Allowed from round 2'}
              onClick={() => setConfirm('match')}
            >
              Surrender match
            </Btn>
            <Btn data-testid="menu-leave" onClick={() => (window.location.href = '/')}>
              Leave to main menu
            </Btn>
          </>
        )}
      </div>
    </div>
  );
}

/** Tab: scoreboard / round info. */
export function Scoreboard() {
  const g = useGame();
  const h = g.state.hud;
  if (!g.commander?.scoreboard || !h) return null;
  const enemy = h.me === 0 ? 1 : 0;
  return (
    <div className="ui-modal" data-testid="scoreboard">
      <div className="ui-result">
        Round {h.round} · {h.score[h.me]} : {h.score[enemy]}
      </div>
      <div className="ui-muted">
        You are the {h.side === 'ATT' ? 'attacker' : 'defender'} · first to a {GLOBAL.winLead}-point
        lead or best of {GLOBAL.maxRounds}
      </div>
      <div className="ui-muted" data-testid="ping">
        Ping {Math.round(g.pingMs)} ms
      </div>
      <table className="ui-table">
        <tbody>
          {g.state.roundLog.map((r) => (
            <tr key={r.round}>
              <td>Round {r.round}</td>
              <td>{r.winner === h.me ? 'You' : 'Enemy'}</td>
              <td>{REASON[r.reason] ?? r.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Online state: waiting for the opponent, reconnecting, connection errors (TECH_PLAN §5.12, §9). */
export function NetOverlay() {
  const g = useGame();
  const err = g.netError();
  if (err) return <ErrorModal kind={kindOfCode(err.code)} message={err.message} />;
  if (g.opponentAway) return <OpponentBanner until={g.opponentAway.until} />;
  if (g.netStatus === 'reconnecting') {
    return (
      <div className="app-net-banner" data-testid="reconnecting">
        Connection lost — reconnecting…
      </div>
    );
  }
  if (!g.state.hud && g.netStatus === 'open' && g.roomCode) {
    return (
      <div className="ui-modal-back" data-testid="waiting-room">
        <div className="ui-modal">
          <div className="ui-muted">Waiting for your opponent. Room code</div>
          <div className="menu-room-code" data-testid="room-code">
            {g.roomCode}
          </div>
          <div className="ui-muted">Share the code, or this link:</div>
          <input
            className="menu-room-link"
            readOnly
            value={`${window.location.origin}/?room=${g.roomCode}`}
            onFocus={(e) => e.currentTarget.select()}
          />
          <Btn data-testid="menu-leave" onClick={() => (window.location.href = '/')}>
            Cancel
          </Btn>
        </div>
      </div>
    );
  }
  return null;
}

/** Banner while the opponent is away: the match is lost when the grace period runs out. */
export function OpponentBanner({ until }: { until: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const t = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  return (
    <div className="app-net-banner" data-testid="opponent-away">
      Opponent disconnected — they lose the match in {left} s unless they return
    </div>
  );
}

/** Rematch (private and bot matches, 20 s window) or "Find new match" (ranked), §11.1. */
export function RematchButton() {
  const g = useGame();
  const [left, setLeft] = useState<number>(REMATCH.windowSeconds);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    const t = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  const bot = g.rematchBot;
  const room = g.roomCode;
  const ranked = !bot && !room && g.isOnline;
  if (!bot && !room && !ranked) return null;
  const go = async (): Promise<void> => {
    setBusy(true);
    setErr('');
    try {
      if (ranked) window.location.href = '/?quick=1';
      else if (bot) window.location.href = `/?match=${(await createBotMatch(bot)).matchId}`;
      else window.location.href = `/?room=${(await rematchRoom(room!)).code}`;
    } catch {
      setBusy(false);
      setErr('Server unavailable');
    }
  };
  return (
    <>
      <Btn
        className="primary"
        data-testid="rematch"
        disabled={busy || (!ranked && left === 0)}
        onClick={() => void go()}
      >
        {ranked ? 'Find new match' : `Rematch (${left} s)`}
      </Btn>
      {err && <span className="ui-err">{err}</span>}
    </>
  );
}

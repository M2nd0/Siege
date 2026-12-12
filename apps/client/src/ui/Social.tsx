import { RANKED, leagueOf } from '@siege/shared';
import { useEffect, useState } from 'react';
import { supabase, useAuth } from '../auth/supabase';
import { Btn } from './Btn';

const LEAGUE_COLOR: Record<string, string> = {
  iron: '#8a8f98',
  bronze: '#b0743a',
  silver: '#c5cbd3',
  gold: '#e3b833',
  diamond: '#5ad1f0',
  master: '#c05af0',
};

export function LeagueBadge({ elo }: { elo: number }) {
  const l = leagueOf(elo);
  return (
    <span className="ui-badge" style={{ background: LEAGUE_COLOR[l] }} data-testid="league">
      {l.toUpperCase()}
    </span>
  );
}

interface Stats {
  att_round_wins: number;
  att_round_losses: number;
  def_round_wins: number;
  def_round_losses: number;
  match_wins: number;
  match_losses: number;
  hero_picks: Record<string, number>;
  total_core_damage: number;
  attack_rounds: number;
  fastest_core_kill_ms: number | null;
  longest_defense_ms: number | null;
}
interface ProfileRow {
  nickname: string;
  elo: number;
  season_elo: number;
  level: number;
  xp: number;
  ranked_games: number;
  stats: Stats | null;
}

const sec = (ms: number | null): string => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`);

/** Profile (P10-6): rating, league, match and round records, hero picks, best times. */
export function ProfileScreen({ onBack }: { onBack: () => void }) {
  const { session } = useAuth();
  const [row, setRow] = useState<ProfileRow | null>(null);
  useEffect(() => {
    if (!session) return;
    void supabase
      .from('public_profiles')
      .select('nickname,elo,season_elo,level,xp,ranked_games,stats')
      .eq('id', session.user.id)
      .maybeSingle()
      .then(({ data }) => setRow(data as ProfileRow | null));
  }, [session]);
  if (!row) return <div className="ui-muted">Loading…</div>;
  const s = row.stats;
  const games = (s?.match_wins ?? 0) + (s?.match_losses ?? 0);
  const need = 500 + 100 * (row.level - 1);
  return (
    <div className="menu-col" data-testid="profile">
      <div className="ui-big">
        {row.nickname} <LeagueBadge elo={row.elo} />
      </div>
      <div>
        Rating {row.elo} · Season {row.season_elo} · Level {row.level}
      </div>
      <div className="ui-muted">
        XP {row.xp} (level n→n+1 needs {need})
      </div>
      {s && (
        <table className="ui-table">
          <tbody>
            <tr>
              <td>Matches</td>
              <td>
                {s.match_wins} W / {s.match_losses} L ({games})
              </td>
            </tr>
            <tr>
              <td>Attacker rounds</td>
              <td>
                {s.att_round_wins} W / {s.att_round_losses} L
              </td>
            </tr>
            <tr>
              <td>Defender rounds</td>
              <td>
                {s.def_round_wins} W / {s.def_round_losses} L
              </td>
            </tr>
            <tr>
              <td>Core damage</td>
              <td>{s.total_core_damage}</td>
            </tr>
            <tr>
              <td>Fastest core kill</td>
              <td>{sec(s.fastest_core_kill_ms)}</td>
            </tr>
            <tr>
              <td>Longest defense</td>
              <td>{sec(s.longest_defense_ms)}</td>
            </tr>
            <tr>
              <td>Hero picks</td>
              <td>
                {Object.entries(s.hero_picks)
                  .map(([k, v]) => `${k} ${v}`)
                  .join(' · ')}
              </td>
            </tr>
          </tbody>
        </table>
      )}
      <Btn onClick={onBack}>Back</Btn>
    </div>
  );
}

interface Row {
  rank: number;
  id: string;
  nickname: string;
  elo: number;
  level: number;
}

/** Leaderboard (P10-6): overall / season top 100, own row highlighted, own rank below if outside. */
export function Leaderboard({ onBack }: { onBack: () => void }) {
  const { session, profile } = useAuth();
  const [kind, setKind] = useState<'all' | 'season'>('all');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [ownRank, setOwnRank] = useState<number | null>(null);
  const pick = (k: 'all' | 'season'): void => {
    setRows(null);
    setOwnRank(null);
    setKind(k);
  };
  useEffect(() => {
    void supabase
      .from(kind === 'all' ? 'leaderboard_all' : 'leaderboard_season')
      .select('rank,id,nickname,elo,level')
      .order('rank')
      .then(({ data }) => setRows((data as Row[] | null) ?? []));
  }, [kind]);
  useEffect(() => {
    if (!profile || !rows || rows.some((r) => r.id === profile.id)) return;
    const col = kind === 'all' ? 'elo' : 'season_elo';
    const value = kind === 'all' ? profile.elo : profile.season_elo;
    void supabase
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .gt(col, value)
      .gte('ranked_games', RANKED.minLeaderboardGames)
      .then(({ count }) => setOwnRank((count ?? 0) + 1));
  }, [profile, rows, kind]);
  return (
    <div className="menu-col" data-testid="leaderboard">
      <div className="ui-row">
        <Btn active={kind === 'all'} onClick={() => pick('all')}>
          Overall
        </Btn>
        <Btn active={kind === 'season'} onClick={() => pick('season')}>
          Season
        </Btn>
      </div>
      {!rows ? (
        <div className="ui-muted">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="ui-muted">
          No ranked players yet ({RANKED.minLeaderboardGames} ranked games needed)
        </div>
      ) : (
        <table className="ui-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Player</th>
              <th>Rating</th>
              <th>League</th>
              <th>Lv</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                className={r.id === session?.user.id ? 'me' : ''}
                data-testid={r.id === session?.user.id ? 'lb-own' : undefined}
              >
                <td>{r.rank}</td>
                <td>{r.nickname}</td>
                <td>{r.elo}</td>
                <td>
                  <LeagueBadge elo={r.elo} />
                </td>
                <td>{r.level}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {ownRank && profile && <div className="ui-muted">Your rank: {ownRank}</div>}
      <Btn onClick={onBack}>Back</Btn>
    </div>
  );
}

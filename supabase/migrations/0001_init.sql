-- SIEGE P10-1: accounts, matches, stats, cosmetics, RLS, views, profile trigger, record_match.
-- Idempotent where practical; applied in order by `pnpm db:push` or the Supabase SQL Editor.

create table public.seasons (
  id serial primary key,
  name text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  check (ends_at > starts_at)
);

create function public.current_season_id() returns int
language sql stable set search_path = '' as $$
  select id from public.seasons where starts_at <= now() and now() < ends_at order by id desc limit 1
$$;

create function public.league_of(elo int) returns text
language sql immutable set search_path = '' as $$
  select case when elo < 900 then 'iron' when elo < 1100 then 'bronze' when elo < 1300 then 'silver'
              when elo < 1500 then 'gold' when elo < 1700 then 'diamond' else 'master' end
$$;

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  nickname text unique not null
    check (char_length(nickname) between 3 and 16 and nickname ~ '^[A-Za-z0-9_]+$'),
  elo int not null default 1000,
  season_elo int not null default 1000,
  season_id int not null references public.seasons,
  ranked_games int not null default 0,
  season_games int not null default 0,
  xp int not null default 0,
  level int not null default 1,
  created_at timestamptz not null default now()
);
create index profiles_elo_idx on public.profiles (elo desc) where ranked_games >= 5;
create index profiles_season_elo_idx on public.profiles (season_id, season_elo desc);
create index profiles_season_fk_idx on public.profiles (season_id);

create table public.matches (
  id uuid primary key,
  mode text not null check (mode in ('ranked','private','bot','tutorial')),
  bot_difficulty text,
  p0 uuid references public.profiles on delete set null,
  p1 uuid references public.profiles on delete set null,
  winner smallint,
  score0 smallint not null default 0,
  score1 smallint not null default 0,
  rounds jsonb not null default '[]',
  started_at timestamptz,
  ended_at timestamptz
);
create index matches_p0_idx on public.matches (p0);
create index matches_p1_idx on public.matches (p1);

create table public.match_players (
  match_id uuid not null references public.matches on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  player_idx smallint not null,
  elo_before int not null,
  elo_after int not null,
  xp_gained int not null default 0,
  primary key (match_id, user_id)
);
create index match_players_user_idx on public.match_players (user_id);

create table public.player_stats (
  user_id uuid primary key references public.profiles on delete cascade,
  att_round_wins int not null default 0,
  att_round_losses int not null default 0,
  def_round_wins int not null default 0,
  def_round_losses int not null default 0,
  match_wins int not null default 0,
  match_losses int not null default 0,
  hero_picks jsonb not null default '{"knight":0,"archer":0,"mage":0,"thief":0}',
  total_core_damage bigint not null default 0,
  attack_rounds int not null default 0,
  fastest_core_kill_ms int,
  longest_defense_ms int
);

create table public.cosmetics (
  id text primary key,
  kind text not null,
  name text not null,
  hero text,
  rarity text not null,
  unlock jsonb not null default '{}'
);

create table public.unlocks (
  user_id uuid not null references public.profiles on delete cascade,
  cosmetic_id text not null references public.cosmetics,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, cosmetic_id)
);
create index unlocks_cosmetic_idx on public.unlocks (cosmetic_id);

create table public.equipped (
  user_id uuid not null references public.profiles on delete cascade,
  slot text not null,
  cosmetic_id text not null references public.cosmetics,
  primary key (user_id, slot)
);
create index equipped_cosmetic_idx on public.equipped (cosmetic_id);

create table public.challenge_pool (
  id text primary key,
  description text not null,
  metric text not null,
  target int not null,
  xp int not null
);

create table public.user_challenges (
  user_id uuid not null references public.profiles on delete cascade,
  day date not null,
  challenge_id text not null references public.challenge_pool,
  progress int not null default 0,
  completed boolean not null default false,
  primary key (user_id, day, challenge_id)
);
create index user_challenges_challenge_idx on public.user_challenges (challenge_id);

create table public.season_rewards (
  user_id uuid not null references public.profiles on delete cascade,
  season_id int not null references public.seasons,
  league text not null,
  primary key (user_id, season_id)
);
create index season_rewards_season_idx on public.season_rewards (season_id);

-- ---------------------------------------------------------------- privileges + RLS
-- Default Supabase grants are wide; start from nothing. Writes other than the ones listed below
-- happen through the service role only (it bypasses RLS and grants).
revoke all on all tables in schema public from anon, authenticated;

alter table public.seasons enable row level security;
alter table public.profiles enable row level security;
alter table public.matches enable row level security;
alter table public.match_players enable row level security;
alter table public.player_stats enable row level security;
alter table public.cosmetics enable row level security;
alter table public.unlocks enable row level security;
alter table public.equipped enable row level security;
alter table public.challenge_pool enable row level security;
alter table public.user_challenges enable row level security;
alter table public.season_rewards enable row level security;

grant select on public.seasons, public.profiles, public.player_stats, public.cosmetics,
  public.challenge_pool, public.equipped to authenticated;
grant select on public.matches, public.match_players, public.unlocks, public.user_challenges,
  public.season_rewards to authenticated;
-- Column-level: a user can change the nickname and nothing else of the profile.
grant update (nickname) on public.profiles to authenticated;
grant insert, update, delete on public.equipped to authenticated;

create policy seasons_read on public.seasons for select to authenticated using (true);
create policy cosmetics_read on public.cosmetics for select to authenticated using (true);
create policy challenge_pool_read on public.challenge_pool for select to authenticated using (true);
-- Nickname, ELO, level and stats are public to logged-in users (the leaderboard needs them).
create policy profiles_read on public.profiles for select to authenticated using (true);
create policy profiles_update_own on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy player_stats_read on public.player_stats for select to authenticated using (true);
create policy equipped_read on public.equipped for select to authenticated using (true);
create policy matches_read_own on public.matches for select to authenticated
  using ((select auth.uid()) in (p0, p1));
create policy match_players_read_own on public.match_players for select to authenticated
  using (user_id = (select auth.uid()));
create policy unlocks_read_own on public.unlocks for select to authenticated
  using (user_id = (select auth.uid()));
create policy user_challenges_read_own on public.user_challenges for select to authenticated
  using (user_id = (select auth.uid()));
create policy season_rewards_read_own on public.season_rewards for select to authenticated
  using (user_id = (select auth.uid()));

create policy equipped_insert_own on public.equipped for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.unlocks u where u.user_id = (select auth.uid()) and u.cosmetic_id = equipped.cosmetic_id));
create policy equipped_update_own on public.equipped for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.unlocks u where u.user_id = (select auth.uid()) and u.cosmetic_id = equipped.cosmetic_id));
create policy equipped_delete_own on public.equipped for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- views (security invoker)
create view public.public_profiles with (security_invoker = true) as
select p.id, p.nickname, p.elo, public.league_of(p.elo) as league, p.level, p.xp,
       p.season_elo, p.ranked_games, to_jsonb(s) - 'user_id' as stats,
       coalesce((select jsonb_object_agg(e.slot, e.cosmetic_id) from public.equipped e where e.user_id = p.id), '{}') as equipped
from public.profiles p left join public.player_stats s on s.user_id = p.id;

create view public.leaderboard_all with (security_invoker = true) as
select row_number() over (order by p.elo desc, p.created_at) as rank, p.id, p.nickname, p.elo,
       public.league_of(p.elo) as league, p.level, p.ranked_games
from public.profiles p where p.ranked_games >= 5
order by p.elo desc, p.created_at limit 100;

create view public.leaderboard_season with (security_invoker = true) as
select row_number() over (order by p.season_elo desc, p.created_at) as rank, p.id, p.nickname,
       p.season_elo as elo, public.league_of(p.season_elo) as league, p.level, p.season_games as ranked_games
from public.profiles p
where p.season_id = public.current_season_id() and p.season_games >= 5
order by p.season_elo desc, p.created_at limit 100;

grant select on public.public_profiles, public.leaderboard_all, public.leaderboard_season to authenticated;

-- ---------------------------------------------------------------- profile trigger
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare nick text; sid int;
begin
  sid := public.current_season_id();
  if sid is null then sid := (select max(id) from public.seasons); end if;
  loop
    nick := 'player_' || lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.profiles where nickname = nick);
  end loop;
  insert into public.profiles (id, nickname, season_id) values (new.id, nick, sid);
  insert into public.player_stats (user_id) values (new.id);
  insert into public.unlocks (user_id, cosmetic_id)
    select new.id, c.id from public.cosmetics c where c.rarity = 'default';
  insert into public.equipped (user_id, slot, cosmetic_id)
    select new.id, c.kind, c.id from public.cosmetics c where c.rarity = 'default';
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- record_match (TECH_PLAN §10.3)
-- payload: {matchId, mode, botDifficulty?, p0?, p1?, winner (0|1), score:[a,b], startedAt?, endedAt?,
--           heroPicks:[class,class], rounds:[{round, attacker, winner, coreDamage, battleTicks, ...}]}
-- Guests are null. Idempotent per matchId. Returns {players:[{idx,userId,eloBefore,eloAfter,eloDelta,xp,level}]}.
create function public.record_match(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (payload->>'matchId')::uuid;
  v_mode text := payload->>'mode';
  v_winner int := (payload->>'winner')::int;
  v_users uuid[] := array[nullif(payload->>'p0','')::uuid, nullif(payload->>'p1','')::uuid];
  v_score int[] := array[(payload->'score'->>0)::int, (payload->'score'->>1)::int];
  v_started timestamptz := coalesce((payload->>'startedAt')::timestamptz, now());
  v_season int := public.current_season_id();
  v_season_row public.seasons;
  v_pelo int[] := array[0,0]; v_pselo int[] := array[0,0]; v_pxp int[] := array[0,0];
  v_pseason int[] := array[0,0]; v_pgames int[] := array[0,0]; v_found boolean[] := array[false,false];
  rec public.profiles;
  v_elo_before int[2]; v_elo_after int[2]; v_selo_after int[2];
  v_delta int[] := array[0,0];
  v_xp int[] := array[0,0];
  v_ranked boolean := (v_mode = 'ranked');
  v_out jsonb := '[]';
  i int; r jsonb; e numeric; s numeric; lvl int; need int; xp_total int;
  rounds_won int; mult numeric; picks text;
  v_att_w int; v_att_l int; v_def_w int; v_def_l int; v_core bigint; v_att_rounds int;
  v_fast int; v_long int; old_season int;
begin
  if v_mode not in ('ranked','private','bot','tutorial') or v_winner not in (0,1) then
    raise exception 'record_match: bad payload';
  end if;
  if v_ranked and (v_users[1] is null or v_users[2] is null) then
    raise exception 'record_match: ranked needs two users';
  end if;
  -- Idempotency: the same match is written once.
  if exists (select 1 from public.matches where id = v_id) then
    return jsonb_build_object('players', coalesce((
      select jsonb_agg(jsonb_build_object('idx', mp.player_idx, 'userId', mp.user_id, 'eloBefore', mp.elo_before,
        'eloAfter', mp.elo_after, 'eloDelta', mp.elo_after - mp.elo_before, 'xp', mp.xp_gained)
        order by mp.player_idx) from public.match_players mp where mp.match_id = v_id), '[]'), 'duplicate', true);
  end if;

  select * into v_season_row from public.seasons where id = v_season;

  -- Lock and load both profiles (fixed order → no deadlocks).
  for i in 1..2 loop
    if v_users[i] is not null then
      select * into rec from public.profiles where id = v_users[i] for update;
      if rec.id is null then v_users[i] := null;
      else v_pelo[i] := rec.elo; v_pselo[i] := rec.season_elo; v_pxp[i] := rec.xp;
           v_pseason[i] := rec.season_id; v_pgames[i] := rec.season_games; end if;
    end if;
  end loop;

  -- ELO (ranked only): K = 32, identical for season ELO.
  for i in 1..2 loop
    v_elo_before[i] := v_pelo[i];
  end loop;
  if v_ranked then
    for i in 1..2 loop
      s := case when v_winner = i - 1 then 1 else 0 end;
      e := 1 / (1 + power(10, ((v_pelo[3 - i] - v_pelo[i])::numeric / 400)));
      v_delta[i] := round(32 * (s - e))::int;
    end loop;
  end if;

  insert into public.matches (id, mode, bot_difficulty, p0, p1, winner, score0, score1, rounds, started_at, ended_at)
  values (v_id, v_mode, payload->>'botDifficulty', v_users[1], v_users[2], v_winner, v_score[1], v_score[2],
          coalesce(payload->'rounds', '[]'), v_started, coalesce((payload->>'endedAt')::timestamptz, now()));

  for i in 1..2 loop
    continue when v_users[i] is null;
    -- season rollover on the first match after a season ended
    old_season := v_pseason[i];
    if v_season is not null and old_season <> v_season then
      insert into public.season_rewards (user_id, season_id, league)
      values (v_users[i], old_season, public.league_of(v_pselo[i])) on conflict do nothing;
      v_pselo[i] := 1000; v_pseason[i] := v_season; v_pgames[i] := 0;
    end if;

    select count(*) into rounds_won from jsonb_array_elements(coalesce(payload->'rounds','[]')) x
      where (x->>'winner')::int = i - 1;
    mult := case when v_mode = 'bot' then 0.5 else 1 end;
    v_xp[i] := case when v_mode = 'tutorial' then 0
                    else floor((case when v_winner = i - 1 then 100 else 50 end + 10 * rounds_won) * mult)::int end;
    xp_total := v_pxp[i] + v_xp[i];
    lvl := 1;
    loop
      need := 500 + 100 * (lvl - 1);
      exit when xp_total < need;
      xp_total := xp_total - need; lvl := lvl + 1;
    end loop;

    v_elo_after[i] := v_pelo[i] + v_delta[i];
    v_selo_after[i] := v_pselo[i] + v_delta[i];
    update public.profiles set elo = v_elo_after[i], season_elo = v_selo_after[i], season_id = v_pseason[i],
      xp = v_pxp[i] + v_xp[i], level = lvl,
      ranked_games = ranked_games + (case when v_ranked then 1 else 0 end),
      season_games = v_pgames[i] + (case when v_ranked then 1 else 0 end)
      where id = v_users[i];

    insert into public.match_players (match_id, user_id, player_idx, elo_before, elo_after, xp_gained)
    values (v_id, v_users[i], i - 1, v_elo_before[i], v_elo_after[i], v_xp[i]);

    -- player_stats
    select count(*) filter (where (x->>'attacker')::int = i-1 and (x->>'winner')::int = i-1),
           count(*) filter (where (x->>'attacker')::int = i-1 and (x->>'winner')::int <> i-1),
           count(*) filter (where (x->>'attacker')::int <> i-1 and (x->>'winner')::int = i-1),
           count(*) filter (where (x->>'attacker')::int <> i-1 and (x->>'winner')::int <> i-1),
           coalesce(sum((x->>'coreDamage')::numeric) filter (where (x->>'attacker')::int = i-1), 0)::bigint,
           count(*) filter (where (x->>'attacker')::int = i-1),
           (min((x->>'battleTicks')::int) filter (where (x->>'attacker')::int = i-1 and (x->>'winner')::int = i-1)) * 50,
           (max((x->>'battleTicks')::int) filter (where (x->>'attacker')::int <> i-1 and (x->>'winner')::int = i-1)) * 50
      into v_att_w, v_att_l, v_def_w, v_def_l, v_core, v_att_rounds, v_fast, v_long
      from jsonb_array_elements(coalesce(payload->'rounds','[]')) x;
    picks := payload->'heroPicks'->>(i-1);
    update public.player_stats set
      att_round_wins = att_round_wins + v_att_w, att_round_losses = att_round_losses + v_att_l,
      def_round_wins = def_round_wins + v_def_w, def_round_losses = def_round_losses + v_def_l,
      match_wins = match_wins + (case when v_winner = i-1 then 1 else 0 end),
      match_losses = match_losses + (case when v_winner = i-1 then 0 else 1 end),
      total_core_damage = total_core_damage + v_core, attack_rounds = attack_rounds + v_att_rounds,
      fastest_core_kill_ms = case when v_fast is null then fastest_core_kill_ms
                                  else least(coalesce(fastest_core_kill_ms, v_fast), v_fast) end,
      longest_defense_ms = case when v_long is null then longest_defense_ms
                                else greatest(coalesce(longest_defense_ms, v_long), v_long) end,
      hero_picks = case when picks in ('knight','archer','mage','thief')
        then jsonb_set(hero_picks, array[picks], to_jsonb(coalesce((hero_picks->>picks)::int, 0) + 1)) else hero_picks end
      where user_id = v_users[i];
  end loop;

  for i in 1..2 loop
    v_out := v_out || jsonb_build_array(jsonb_build_object('idx', i - 1, 'userId', v_users[i],
      'eloBefore', v_elo_before[i], 'eloAfter', coalesce(v_elo_after[i], v_elo_before[i]),
      'eloDelta', v_delta[i], 'xp', v_xp[i]));
  end loop;
  return jsonb_build_object('players', v_out);
end $$;
revoke execute on function public.record_match(jsonb) from public, anon, authenticated;
grant execute on function public.record_match(jsonb) to service_role;

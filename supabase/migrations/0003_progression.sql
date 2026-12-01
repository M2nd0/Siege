-- SIEGE P11: XP/level helpers, level-reward and league-emblem grants, daily challenges, tutorial
-- completion, and record_match v2 (replaces the P10 function; same signature).
-- The cosmetics themselves are seeded by 0004_catalog_seed.sql (generated from catalog.ts).

alter table public.profiles add column if not exists tutorial_done boolean not null default false;

-- ---------------------------------------------------------------- helpers
-- XP needed for level n -> n+1 is 500 + 100 * (n - 1) (TECH_PLAN §10.3).
create or replace function public.level_for_xp(total int) returns int
language plpgsql immutable set search_path = '' as $$
declare lvl int := 1; rest int := greatest(total, 0);
begin
  while rest >= 500 + 100 * (lvl - 1) loop
    rest := rest - (500 + 100 * (lvl - 1));
    lvl := lvl + 1;
  end loop;
  return lvl;
end $$;

-- Grants every level reward up to `lvl` the user does not own yet; returns the new cosmetic ids.
create or replace function public.grant_level_unlocks(uid uuid, lvl int) returns text[]
language plpgsql security definer set search_path = '' as $$
declare granted text[];
begin
  with ins as (
    insert into public.unlocks (user_id, cosmetic_id)
    select uid, c.id from public.cosmetics c
    where c.unlock->>'type' = 'level' and (c.unlock->>'level')::int <= lvl
    on conflict do nothing returning cosmetic_id
  ) select coalesce(array_agg(cosmetic_id order by cosmetic_id), '{}') into granted from ins;
  return granted;
end $$;
revoke execute on function public.grant_level_unlocks(uuid, int) from public, anon, authenticated;

-- Stat sum over the rounds of a payload for one player index (0|1).
create or replace function public.round_stat(payload jsonb, idx int, key text) returns int
language sql immutable set search_path = '' as $$
  select coalesce(sum(((x->'stats'->idx)->>key)::int), 0)::int
  from jsonb_array_elements(coalesce(payload->'rounds', '[]')) x
$$;

-- 3 challenges per user and UTC day, chosen by a hash of (user, day, challenge): deterministic.
create or replace function public.ensure_daily_challenges(uid uuid, d date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.user_challenges where user_id = uid and day = d) then return; end if;
  insert into public.user_challenges (user_id, day, challenge_id)
  select uid, d, p.id from public.challenge_pool p
  order by md5(uid::text || d::text || p.id) limit 3
  on conflict do nothing;
end $$;
revoke execute on function public.ensure_daily_challenges(uuid, date) from public, anon, authenticated;

-- The signed-in user's challenges of today (UTC), created on first call.
create or replace function public.my_daily_challenges()
returns table (day date, challenge_id text, description text, metric text, target int, xp int,
               progress int, completed boolean)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); d date := (now() at time zone 'utc')::date;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  perform public.ensure_daily_challenges(uid, d);
  return query select c.day, c.challenge_id, p.description, p.metric, p.target, p.xp, c.progress, c.completed
    from public.user_challenges c join public.challenge_pool p on p.id = c.challenge_id
    where c.user_id = uid and c.day = d order by c.challenge_id;
end $$;
revoke execute on function public.my_daily_challenges() from public, anon;
grant execute on function public.my_daily_challenges() to authenticated;

-- One-time tutorial reward: 200 XP (TECH_PLAN §10.3, §12.4). Service role only.
create or replace function public.complete_tutorial(uid uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare rec public.profiles; lvl int; unl text[] := '{}';
begin
  select * into rec from public.profiles where id = uid for update;
  if rec.id is null then return jsonb_build_object('granted', false, 'reason', 'no profile'); end if;
  if rec.tutorial_done then
    return jsonb_build_object('granted', false, 'xp', rec.xp, 'level', rec.level);
  end if;
  lvl := public.level_for_xp(rec.xp + 200);
  update public.profiles set tutorial_done = true, xp = rec.xp + 200, level = lvl where id = uid;
  unl := public.grant_level_unlocks(uid, lvl);
  return jsonb_build_object('granted', true, 'xpGained', 200, 'xp', rec.xp + 200, 'level', lvl,
                            'levelBefore', rec.level, 'unlocks', to_jsonb(unl));
end $$;
revoke execute on function public.complete_tutorial(uuid) from public, anon, authenticated;
grant execute on function public.complete_tutorial(uuid) to service_role;

-- ---------------------------------------------------------------- record_match v2
-- payload: {matchId, mode, botDifficulty?, p0?, p1?, winner (0|1), score:[a,b], startedAt?, endedAt?,
--   heroPicks:[class,class], rounds:[{round, attacker, winner, coreDamage, battleTicks,
--   stats:[{heroKills, wallsDestroyed, wavesRepelled, chargesPlanted, tunnelsOpened} x2]}]}
-- Returns {players:[{idx, userId, eloBefore, eloAfter, eloDelta, xp, baseXp, challengeXp, level,
--   levelBefore, xpTotal, unlocks:[ids], challenges:[{id, description, progress, target, completed, xp}]}]}.
create or replace function public.record_match(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (payload->>'matchId')::uuid;
  v_mode text := payload->>'mode';
  v_winner int := (payload->>'winner')::int;
  v_users uuid[] := array[nullif(payload->>'p0','')::uuid, nullif(payload->>'p1','')::uuid];
  v_score int[] := array[(payload->'score'->>0)::int, (payload->'score'->>1)::int];
  v_started timestamptz := coalesce((payload->>'startedAt')::timestamptz, now());
  v_ended timestamptz := coalesce((payload->>'endedAt')::timestamptz, now());
  v_day date := (coalesce((payload->>'endedAt')::timestamptz, now()) at time zone 'utc')::date;
  v_season int := public.current_season_id();
  v_pelo int[] := array[0,0]; v_pselo int[] := array[0,0]; v_pxp int[] := array[0,0];
  v_plvl int[] := array[1,1];
  v_pseason int[] := array[0,0]; v_pgames int[] := array[0,0];
  rec public.profiles;
  v_elo_before int[2]; v_elo_after int[2]; v_selo_after int[2];
  v_delta int[] := array[0,0];
  v_base int[] := array[0,0]; v_chxp int[] := array[0,0]; v_lvl int[] := array[1,1];
  v_unl text[];
  v_extra jsonb[] := array[null::jsonb, null::jsonb];
  v_ranked boolean := (v_mode = 'ranked');
  v_out jsonb := '[]';
  i int; e numeric; s numeric; lvl int; xp_total int;
  rounds_won int; mult numeric; picks text;
  v_att_w int; v_att_l int; v_def_w int; v_def_l int; v_core bigint; v_att_rounds int;
  v_fast int; v_long int; old_season int; ch record; val int; v_chs jsonb; league text;
  c_progress int; c_done boolean;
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

  -- Lock and load both profiles (fixed order -> no deadlocks).
  for i in 1..2 loop
    if v_users[i] is not null then
      select * into rec from public.profiles where id = v_users[i] for update;
      if rec.id is null then v_users[i] := null;
      else v_pelo[i] := rec.elo; v_pselo[i] := rec.season_elo; v_pxp[i] := rec.xp; v_plvl[i] := rec.level;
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
          coalesce(payload->'rounds', '[]'), v_started, v_ended);

  for i in 1..2 loop
    continue when v_users[i] is null;
    v_unl := '{}';
    -- Season rollover on the first match after a season ended; the league reached at the old
    -- season's end grants its emblem (TECH_PLAN §10.3).
    old_season := v_pseason[i];
    if v_season is not null and old_season <> v_season then
      league := public.league_of(v_pselo[i]);
      insert into public.season_rewards (user_id, season_id, league)
      values (v_users[i], old_season, league) on conflict do nothing;
      insert into public.unlocks (user_id, cosmetic_id) values (v_users[i], 'emblem_league_' || league)
        on conflict do nothing;
      if found then v_unl := v_unl || ('emblem_league_' || league); end if;
      v_pselo[i] := 1000; v_pseason[i] := v_season; v_pgames[i] := 0;
    end if;

    select count(*) into rounds_won from jsonb_array_elements(coalesce(payload->'rounds','[]')) x
      where (x->>'winner')::int = i - 1;
    mult := case when v_mode = 'bot' then 0.5 else 1 end;
    v_base[i] := case when v_mode = 'tutorial' then 0
                      else floor((case when v_winner = i - 1 then 100 else 50 end + 10 * rounds_won) * mult)::int end;

    -- player_stats inputs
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

    -- Daily challenges (not for tutorial matches): progress from this match, XP on completion.
    v_chs := '[]';
    if v_mode <> 'tutorial' then
      perform public.ensure_daily_challenges(v_users[i], v_day);
      for ch in select c.challenge_id, c.progress, c.completed, p.description, p.metric, p.target, p.xp
                from public.user_challenges c join public.challenge_pool p on p.id = c.challenge_id
                where c.user_id = v_users[i] and c.day = v_day order by c.challenge_id loop
        val := case ch.metric
          when 'def_round_wins' then v_def_w
          when 'att_round_wins' then v_att_w
          when 'core_damage' then least(v_core, 1000000)::int
          when 'hero_kills' then public.round_stat(payload, i - 1, 'heroKills')
          when 'wall_destroyed' then public.round_stat(payload, i - 1, 'wallsDestroyed')
          when 'waves_repelled' then public.round_stat(payload, i - 1, 'wavesRepelled')
          when 'plant_charge' then public.round_stat(payload, i - 1, 'chargesPlanted')
          when 'open_tunnel' then public.round_stat(payload, i - 1, 'tunnelsOpened')
          when 'win_knight' then case when v_winner = i - 1 and picks = 'knight' then 1 else 0 end
          when 'win_archer' then case when v_winner = i - 1 and picks = 'archer' then 1 else 0 end
          when 'win_mage' then case when v_winner = i - 1 and picks = 'mage' then 1 else 0 end
          when 'win_thief' then case when v_winner = i - 1 and picks = 'thief' then 1 else 0 end
          else 0 end;
        c_progress := ch.progress; c_done := ch.completed;
        if not ch.completed and val > 0 then
          c_progress := least(ch.target, ch.progress + val);
          c_done := c_progress >= ch.target;
          update public.user_challenges set progress = c_progress, completed = c_done
            where user_id = v_users[i] and day = v_day and challenge_id = ch.challenge_id;
          if c_done then v_chxp[i] := v_chxp[i] + ch.xp; end if;
        end if;
        v_chs := v_chs || jsonb_build_array(jsonb_build_object('id', ch.challenge_id,
          'description', ch.description, 'progress', c_progress, 'target', ch.target,
          'completed', c_done, 'xp', ch.xp));
      end loop;
    end if;

    xp_total := v_pxp[i] + v_base[i] + v_chxp[i];
    lvl := public.level_for_xp(xp_total);
    v_lvl[i] := lvl;
    v_unl := v_unl || public.grant_level_unlocks(v_users[i], lvl);

    v_elo_after[i] := v_pelo[i] + v_delta[i];
    v_selo_after[i] := v_pselo[i] + v_delta[i];
    update public.profiles set elo = v_elo_after[i], season_elo = v_selo_after[i], season_id = v_pseason[i],
      xp = xp_total, level = lvl,
      ranked_games = ranked_games + (case when v_ranked then 1 else 0 end),
      season_games = v_pgames[i] + (case when v_ranked then 1 else 0 end)
      where id = v_users[i];

    insert into public.match_players (match_id, user_id, player_idx, elo_before, elo_after, xp_gained)
    values (v_id, v_users[i], i - 1, v_elo_before[i], v_elo_after[i], v_base[i] + v_chxp[i]);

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

    v_extra[i] := jsonb_build_object('unlocks', to_jsonb(v_unl), 'challenges', v_chs, 'xpTotal', xp_total);
  end loop;

  for i in 1..2 loop
    v_out := v_out || jsonb_build_array(jsonb_build_object('idx', i - 1, 'userId', v_users[i],
      'eloBefore', v_elo_before[i], 'eloAfter', coalesce(v_elo_after[i], v_elo_before[i]),
      'eloDelta', v_delta[i], 'xp', v_base[i] + v_chxp[i], 'baseXp', v_base[i], 'challengeXp', v_chxp[i],
      'level', v_lvl[i], 'levelBefore', v_plvl[i]) || coalesce(v_extra[i], '{}'));
  end loop;
  return jsonb_build_object('players', v_out);
end $$;
revoke execute on function public.record_match(jsonb) from public, anon, authenticated;
grant execute on function public.record_match(jsonb) to service_role;

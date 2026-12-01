-- SIEGE P10-1 seed: seasons (one per calendar quarter, 2026 Q4 – 2028 Q4), default cosmetics
-- (one per equip slot; the full catalog is P11), the daily-challenge pool (TECH_PLAN §10.4).
insert into public.seasons (name, starts_at, ends_at)
select 'Season ' || n, q, q + interval '3 months'
from (select row_number() over (order by q) as n, q
      from generate_series(timestamptz '2026-10-01 00:00:00+00', timestamptz '2028-10-01 00:00:00+00', interval '3 months') q) t
where not exists (select 1 from public.seasons);

insert into public.cosmetics (id, kind, name, hero, rarity, unlock) values
  ('skin_knight_default','skin_knight','Knight – Standard','knight','default','{"type":"default"}'),
  ('skin_archer_default','skin_archer','Archer – Standard','archer','default','{"type":"default"}'),
  ('skin_mage_default','skin_mage','Mage – Standard','mage','default','{"type":"default"}'),
  ('skin_thief_default','skin_thief','Thief – Standard','thief','default','{"type":"default"}'),
  ('army_color_default','army_color','Standard colours',null,'default','{"type":"default"}'),
  ('banner_default','banner','Plain banner',null,'default','{"type":"default"}'),
  ('wall_style_default','wall_style','Stone',null,'default','{"type":"default"}'),
  ('victory_att_default','victory_att','Standard',null,'default','{"type":"default"}'),
  ('victory_def_default','victory_def','Standard',null,'default','{"type":"default"}'),
  ('title_default','title','Recruit',null,'default','{"type":"default"}'),
  ('emblem_default','emblem','No emblem',null,'default','{"type":"default"}')
on conflict (id) do nothing;

insert into public.challenge_pool (id, description, metric, target, xp) values
  ('def_round_wins','Win 2 rounds as defender','def_round_wins',2,150),
  ('att_round_wins','Win 2 rounds as attacker','att_round_wins',2,150),
  ('core_damage','Deal 3000 core damage','core_damage',3000,200),
  ('hero_kills','Kill 5 heroes','hero_kills',5,200),
  ('wall_destroyed','Destroy 10 wall segments','wall_destroyed',10,200),
  ('waves_repelled','Repel 5 waves','waves_repelled',5,200),
  ('win_knight','Win a match with the Knight','win_knight',1,250),
  ('win_archer','Win a match with the Archer','win_archer',1,250),
  ('win_mage','Win a match with the Mage','win_mage',1,250),
  ('win_thief','Win a match with the Thief','win_thief',1,250),
  ('plant_charge','Plant a Thief charge','plant_charge',1,200),
  ('open_tunnel','Open a tunnel','open_tunnel',1,200)
on conflict (id) do nothing;

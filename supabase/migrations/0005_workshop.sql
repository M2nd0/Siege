-- SIEGE M3: map workshop (docs/MAP_EDITOR_PLAN.md D5, D6). No reports (user decision Q3).
create table public.maps (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  title text not null check (char_length(title) between 3 and 40),
  description text not null default '' check (char_length(description) <= 500),
  document jsonb not null check (pg_column_size(document) <= 120000),
  version int not null default 1 check (version >= 1),
  -- 'hidden' is for manual takedown by the operator only.
  status text not null default 'published' check (status in ('published', 'hidden', 'deleted')),
  plays int not null default 0,
  likes int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index maps_owner_created on public.maps (owner_id, created_at);
create index maps_published_new on public.maps (created_at) where status = 'published';

create table public.map_likes (
  map_id uuid not null references public.maps on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  primary key (map_id, user_id)
);

alter table public.matches
  add column map_id uuid references public.maps on delete set null,
  add column map_version int;

alter table public.maps enable row level security;
alter table public.map_likes enable row level security;

-- Anyone can read published maps; owners can also read their own rows. Writes go through the Worker.
create policy maps_read on public.maps for select
  using (status = 'published' or owner_id = auth.uid());
create policy map_likes_own on public.map_likes for select
  using (user_id = auth.uid());

-- Counters, called by the Worker with the service role.
create or replace function public.map_play(p_map uuid) returns void
  language sql security definer set search_path = public as $$
  update public.maps set plays = plays + 1 where id = p_map and status = 'published';
$$;

create or replace function public.map_like_toggle(p_map uuid, p_user uuid) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  liked boolean;
  n int;
begin
  if exists (select 1 from public.map_likes where map_id = p_map and user_id = p_user) then
    delete from public.map_likes where map_id = p_map and user_id = p_user;
    liked := false;
  else
    insert into public.map_likes (map_id, user_id) values (p_map, p_user);
    liked := true;
  end if;
  update public.maps
    set likes = (select count(*) from public.map_likes where map_id = p_map)
    where id = p_map
    returning likes into n;
  return jsonb_build_object('liked', liked, 'likes', coalesce(n, 0));
end $$;

revoke execute on function public.map_play(uuid) from public, anon, authenticated;
revoke execute on function public.map_like_toggle(uuid, uuid) from public, anon, authenticated;

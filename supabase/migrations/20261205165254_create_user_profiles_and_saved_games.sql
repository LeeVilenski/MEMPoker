create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (char_length(username) between 3 and 24),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index profiles_username_lower_unique
  on public.profiles (lower(username));

alter table public.profiles enable row level security;

create policy "Profiles are readable by signed-in users"
  on public.profiles for select
  to authenticated
  using (true);

create policy "Users can create their own profile"
  on public.profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

create policy "Users can update their own profile"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create table public.saved_games (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'Saved game',
  mode text not null check (mode in ('cash', 'tournament')),
  hand_number integer not null default 0 check (hand_number >= 0),
  tournament_name text,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index saved_games_user_updated_idx
  on public.saved_games (user_id, updated_at desc);

alter table public.saved_games enable row level security;

create policy "Users can view their own saved games"
  on public.saved_games for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can create their own saved games"
  on public.saved_games for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update their own saved games"
  on public.saved_games for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete their own saved games"
  on public.saved_games for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.saved_games to authenticated;

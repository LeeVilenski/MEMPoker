create schema if not exists private;

create or replace function private.handle_new_mempoker_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  chosen_username text;
begin
  chosen_username := nullif(btrim(new.raw_user_meta_data ->> 'username'), '');
  if chosen_username is null then
    chosen_username := split_part(coalesce(new.email, 'player'), '@', 1);
  end if;

  insert into public.profiles (id, username)
  values (new.id, chosen_username);

  return new;
end;
$$;

revoke all on function private.handle_new_mempoker_user() from public, anon, authenticated;

create trigger on_auth_user_created_mempoker_profile
  after insert on auth.users
  for each row execute function private.handle_new_mempoker_user();

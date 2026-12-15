-- ramlive: RLS, grants, signup trigger

alter table public.profiles     enable row level security;
alter table public.admins       enable row level security;
alter table public.games        enable row level security;
alter table public.outcomes     enable row level security;
alter table public.bets         enable row level security;
alter table public.transactions enable row level security;

-- Start from nothing: Supabase grants everything on public tables to anon/authenticated by default.
revoke all on public.profiles, public.admins, public.games, public.outcomes, public.bets, public.transactions
  from public, anon, authenticated;
revoke all on sequence public.transactions_id_seq from public, anon, authenticated;

-- Clients may only read. Every write goes through a SECURITY DEFINER function.
grant select on public.profiles, public.games, public.outcomes, public.bets, public.transactions to authenticated;
-- public.admins: no client access at all.

create policy "read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()));

create policy "read games" on public.games
  for select to authenticated using (true);

create policy "read outcomes" on public.outcomes
  for select to authenticated using (true);

create policy "read own bets" on public.bets
  for select to authenticated using (user_id = (select auth.uid()));

create policy "read own transactions" on public.transactions
  for select to authenticated using (user_id = (select auth.uid()));

-- Signup: create the profile and the 1,000 coin starting balance.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := trim(coalesce(new.raw_user_meta_data ->> 'username', ''));
begin
  if v_username !~ '^[A-Za-z0-9_]{3,20}$' then
    raise exception 'Username must be 3-20 letters, numbers or underscores';
  end if;

  insert into public.profiles (id, username, balance) values (new.id, v_username, 1000);
  insert into public.transactions (user_id, amount, balance_after, kind)
  values (new.id, 1000, 1000, 'signup');
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

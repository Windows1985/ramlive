-- ramlive: RPC functions. All SECURITY DEFINER with an empty search_path
-- (every name is schema-qualified; pg_catalog is always searched first).
-- Lock order everywhere: games -> profiles (ordered by user id), to avoid deadlocks.

------------------------------------------------------------------------
-- Read helpers
------------------------------------------------------------------------
create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;

create function public.username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from public.profiles where lower(username) = lower(trim(p_username)));
$$;

create function public.get_leaderboard()
returns table (username text, balance bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select p.username, p.balance
  from public.profiles p
  order by p.balance desc, lower(p.username)
  limit 100;
$$;

create function public.admin_list_users()
returns table (id uuid, username text, email text, balance bigint, is_admin boolean, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  return query
    select p.id, p.username, u.email::text, p.balance,
           exists (select 1 from public.admins a where a.user_id = p.id), p.created_at
    from public.profiles p
    join auth.users u on u.id = p.id
    order by lower(p.username);
end;
$$;

------------------------------------------------------------------------
-- place_bet
------------------------------------------------------------------------
create function public.place_bet(p_outcome_id uuid, p_stake bigint, p_seen_odds numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_game_id  uuid;
  v_game     public.games%rowtype;
  v_odds     numeric;
  v_balance  bigint;
  v_payout   bigint;
  v_bet_id   uuid;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if p_stake is null or p_stake <= 0 then
    raise exception 'Stake must be a whole number greater than 0';
  end if;
  if p_seen_odds is null then
    raise exception 'Odds are required';
  end if;

  select game_id into v_game_id from public.outcomes where id = p_outcome_id;
  if v_game_id is null then
    raise exception 'Selection not found';
  end if;

  -- Share lock: many bets can be placed at once, but odds edits,
  -- settlement and voids (FOR UPDATE) wait for us and vice versa.
  select * into v_game from public.games where id = v_game_id for share;

  if v_game.status <> 'scheduled' or clock_timestamp() >= v_game.starts_at then
    raise exception 'Betting is closed for this game';
  end if;

  -- Real odds come from the database, read after taking the lock.
  select odds into v_odds from public.outcomes where id = p_outcome_id;
  if v_odds <> p_seen_odds then
    raise exception 'ODDS_CHANGED' using detail = v_odds::text,
      hint = 'The odds have changed. Review the new odds and try again.';
  end if;

  select balance into v_balance from public.profiles where id = v_uid for update;
  if v_balance is null then
    raise exception 'Profile not found';
  end if;
  if v_balance < p_stake then
    raise exception 'Insufficient balance';
  end if;

  v_payout := floor(p_stake * v_odds)::bigint;

  update public.profiles set balance = balance - p_stake where id = v_uid
    returning balance into v_balance;

  insert into public.bets (user_id, game_id, outcome_id, stake, odds, potential_payout)
  values (v_uid, v_game_id, p_outcome_id, p_stake, v_odds, v_payout)
  returning id into v_bet_id;

  insert into public.transactions (user_id, amount, balance_after, kind, bet_id)
  values (v_uid, -p_stake, v_balance, 'bet', v_bet_id);

  return jsonb_build_object('bet_id', v_bet_id, 'balance', v_balance,
                            'odds', v_odds, 'potential_payout', v_payout);
end;
$$;

------------------------------------------------------------------------
-- create_game / update_game
------------------------------------------------------------------------
create function public.create_game(
  p_sport text, p_league text, p_home_team text, p_away_team text,
  p_starts_at timestamptz, p_home_odds numeric, p_away_odds numeric,
  p_draw_odds numeric default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_starts_at is null or p_starts_at <= clock_timestamp() then
    raise exception 'Start time must be in the future';
  end if;
  if p_home_odds is null or p_away_odds is null or p_home_odds <= 1 or p_away_odds <= 1
     or (p_draw_odds is not null and p_draw_odds <= 1) then
    raise exception 'Odds must be greater than 1';
  end if;

  insert into public.games (sport, league, home_team, away_team, starts_at)
  values (trim(p_sport), trim(p_league), trim(p_home_team), trim(p_away_team), p_starts_at)
  returning id into v_id;

  insert into public.outcomes (game_id, kind, odds) values (v_id, 'home', p_home_odds), (v_id, 'away', p_away_odds);
  if p_draw_odds is not null then
    insert into public.outcomes (game_id, kind, odds) values (v_id, 'draw', p_draw_odds);
  end if;

  return v_id;
end;
$$;

create function public.update_game(
  p_game_id uuid, p_starts_at timestamptz,
  p_home_odds numeric, p_away_odds numeric, p_draw_odds numeric default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_game      public.games%rowtype;
  v_has_draw  boolean;
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select * into v_game from public.games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found';
  end if;
  if v_game.status <> 'scheduled' or clock_timestamp() >= v_game.starts_at then
    raise exception 'Game has already started or finished and can no longer be edited';
  end if;
  if p_starts_at is null or p_starts_at <= clock_timestamp() then
    raise exception 'Start time must be in the future';
  end if;
  if p_home_odds is null or p_away_odds is null or p_home_odds <= 1 or p_away_odds <= 1
     or (p_draw_odds is not null and p_draw_odds <= 1) then
    raise exception 'Odds must be greater than 1';
  end if;

  select exists (select 1 from public.outcomes where game_id = p_game_id and kind = 'draw') into v_has_draw;
  if v_has_draw and p_draw_odds is null then
    raise exception 'Draw odds are required for this game';
  end if;
  if not v_has_draw and p_draw_odds is not null then
    raise exception 'This game does not offer a draw';
  end if;

  update public.games set starts_at = p_starts_at where id = p_game_id;
  -- Existing bets keep the odds stored on the bet row.
  update public.outcomes set odds = p_home_odds where game_id = p_game_id and kind = 'home';
  update public.outcomes set odds = p_away_odds where game_id = p_game_id and kind = 'away';
  if v_has_draw then
    update public.outcomes set odds = p_draw_odds where game_id = p_game_id and kind = 'draw';
  end if;
end;
$$;

------------------------------------------------------------------------
-- Internal: refund every pending bet on a game (caller holds the game lock)
------------------------------------------------------------------------
create function public._refund_game_bets(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r          record;
  v_balance  bigint;
begin
  for r in
    select id, user_id, stake from public.bets
    where game_id = p_game_id and status = 'pending'
    order by user_id, id
    for update
  loop
    update public.profiles set balance = balance + r.stake where id = r.user_id
      returning balance into v_balance;
    update public.bets set status = 'refunded', settled_at = now() where id = r.id;
    insert into public.transactions (user_id, amount, balance_after, kind, bet_id)
    values (r.user_id, r.stake, v_balance, 'refund', r.id);
  end loop;
end;
$$;

------------------------------------------------------------------------
-- settle_game
------------------------------------------------------------------------
create function public.settle_game(p_game_id uuid, p_home_score integer, p_away_score integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_game     public.games%rowtype;
  v_kind     text;
  v_winner   uuid;
  r          record;
  v_balance  bigint;
  v_result   text;
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_home_score is null or p_away_score is null or p_home_score < 0 or p_away_score < 0 then
    raise exception 'Scores must be whole numbers of 0 or more';
  end if;

  -- Row lock: a second concurrent call waits here, then sees status <> 'scheduled'.
  select * into v_game from public.games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found';
  end if;
  if v_game.status <> 'scheduled' then
    raise exception 'Game has already been %', v_game.status;
  end if;
  if clock_timestamp() < v_game.starts_at then
    raise exception 'Game has not started yet';
  end if;

  v_kind := case when p_home_score > p_away_score then 'home'
                 when p_away_score > p_home_score then 'away'
                 else 'draw' end;

  select id into v_winner from public.outcomes where game_id = p_game_id and kind = v_kind;

  if v_winner is null then
    -- Tied, and Draw was not offered: refund everyone.
    perform public._refund_game_bets(p_game_id);
    v_result := 'refunded';
  else
    for r in
      select id, user_id, potential_payout, outcome_id from public.bets
      where game_id = p_game_id and status = 'pending'
      order by user_id, id
      for update
    loop
      if r.outcome_id = v_winner then
        update public.profiles set balance = balance + r.potential_payout where id = r.user_id
          returning balance into v_balance;
        update public.bets set status = 'won', settled_at = now() where id = r.id;
        insert into public.transactions (user_id, amount, balance_after, kind, bet_id)
        values (r.user_id, r.potential_payout, v_balance, 'payout', r.id);
      else
        update public.bets set status = 'lost', settled_at = now() where id = r.id;
      end if;
    end loop;
    v_result := v_kind;
  end if;

  update public.games
     set status = 'settled', home_score = p_home_score, away_score = p_away_score, settled_at = now()
   where id = p_game_id;

  return jsonb_build_object('result', v_result);
end;
$$;

------------------------------------------------------------------------
-- void_game
------------------------------------------------------------------------
create function public.void_game(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_game public.games%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select * into v_game from public.games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found';
  end if;
  if v_game.status <> 'scheduled' then
    raise exception 'Game has already been %', v_game.status;
  end if;

  perform public._refund_game_bets(p_game_id);
  update public.games set status = 'void', settled_at = now() where id = p_game_id;
end;
$$;

------------------------------------------------------------------------
-- adjust_balance
------------------------------------------------------------------------
create function public.adjust_balance(p_user_id uuid, p_amount bigint, p_reason text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance bigint;
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_amount is null or p_amount = 0 then
    raise exception 'Amount must be a non-zero whole number';
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'A reason is required';
  end if;

  select balance into v_balance from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'User not found';
  end if;
  if v_balance + p_amount < 0 then
    raise exception 'Balance cannot go below zero (current balance: %)', v_balance;
  end if;

  update public.profiles set balance = balance + p_amount where id = p_user_id
    returning balance into v_balance;
  insert into public.transactions (user_id, amount, balance_after, kind, reason, created_by)
  values (p_user_id, p_amount, v_balance, 'admin_adjust', trim(p_reason), auth.uid());

  return v_balance;
end;
$$;

------------------------------------------------------------------------
-- Execute privileges: nothing for public/anon; only what is needed for authenticated.
------------------------------------------------------------------------
revoke execute on function
  public.is_admin(),
  public.username_available(text),
  public.get_leaderboard(),
  public.admin_list_users(),
  public.place_bet(uuid, bigint, numeric),
  public.create_game(text, text, text, text, timestamptz, numeric, numeric, numeric),
  public.update_game(uuid, timestamptz, numeric, numeric, numeric),
  public._refund_game_bets(uuid),
  public.settle_game(uuid, integer, integer),
  public.void_game(uuid),
  public.adjust_balance(uuid, bigint, text)
from public, anon, authenticated;

grant execute on function
  public.is_admin(),
  public.get_leaderboard(),
  public.admin_list_users(),
  public.place_bet(uuid, bigint, numeric),
  public.create_game(text, text, text, text, timestamptz, numeric, numeric, numeric),
  public.update_game(uuid, timestamptz, numeric, numeric, numeric),
  public.settle_game(uuid, integer, integer),
  public.void_game(uuid),
  public.adjust_balance(uuid, bigint, text)
to authenticated;

-- Needed on the sign-up screen, before the user has a session.
grant execute on function public.username_available(text) to anon, authenticated;
-- public._refund_game_bets is internal only: no grants.

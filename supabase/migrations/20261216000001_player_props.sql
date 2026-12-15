-- ramlive: player props ("Player: N+ stat", Yes / No), e.g. "J. Smith: 10+ rebounds".
-- Yes wins when the player's final stat >= threshold. Integer thresholds, so there are no ties.

------------------------------------------------------------------------
-- Tables
------------------------------------------------------------------------
create table public.props (
  id            uuid primary key default gen_random_uuid(),
  game_id       uuid not null references public.games (id) on delete cascade,
  player        text not null check (length(trim(player)) between 1 and 80),
  stat          text not null check (length(trim(stat)) between 1 and 40),
  threshold     integer not null check (threshold between 1 and 1000),
  status        text not null default 'open' check (status in ('open', 'settled', 'void')),
  result_value  integer check (result_value >= 0),
  settled_at    timestamptz,
  created_at    timestamptz not null default now(),
  check (status <> 'settled' or result_value is not null),
  unique (id, game_id)
);
create index props_game_id_idx on public.props (game_id);

-- Outcomes now belong either to the game-winner market (prop_id null: home/away/draw)
-- or to a prop (yes/no). The composite FK keeps a prop outcome on the prop's own game.
alter table public.outcomes drop constraint outcomes_game_id_kind_key;
alter table public.outcomes drop constraint outcomes_kind_check;
alter table public.outcomes add column prop_id uuid;
alter table public.outcomes add constraint outcomes_prop_id_fkey
  foreign key (prop_id, game_id) references public.props (id, game_id) on delete cascade;
alter table public.outcomes add constraint outcomes_kind_check check (
  (prop_id is null and kind in ('home', 'away', 'draw')) or
  (prop_id is not null and kind in ('yes', 'no')));
create unique index outcomes_game_kind_key on public.outcomes (game_id, kind) where prop_id is null;
create unique index outcomes_prop_kind_key on public.outcomes (prop_id, kind) where prop_id is not null;
create index outcomes_prop_id_idx on public.outcomes (prop_id);

alter table public.props enable row level security;
revoke all on public.props from public, anon, authenticated;
grant select on public.props to authenticated;
create policy "read props" on public.props for select to authenticated using (true);

------------------------------------------------------------------------
-- Refund helper: one market (winner market when p_prop_id is null) or the whole game.
-- Caller must hold the game lock.
------------------------------------------------------------------------
create function public._refund_bets(p_game_id uuid, p_prop_id uuid, p_all boolean)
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
    select b.id, b.user_id, b.stake
    from public.bets b
    join public.outcomes o on o.id = b.outcome_id
    where b.game_id = p_game_id and b.status = 'pending'
      and (p_all or o.prop_id is not distinct from p_prop_id)
    order by b.user_id, b.id
    for update of b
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
-- place_bet: same as before, plus the prop must still be open.
------------------------------------------------------------------------
create or replace function public.place_bet(p_outcome_id uuid, p_stake bigint, p_seen_odds numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid          uuid := auth.uid();
  v_game_id      uuid;
  v_prop_id      uuid;
  v_prop_status  text;
  v_game         public.games%rowtype;
  v_odds         numeric;
  v_balance      bigint;
  v_payout       bigint;
  v_bet_id       uuid;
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

  select game_id, prop_id into v_game_id, v_prop_id from public.outcomes where id = p_outcome_id;
  if v_game_id is null then
    raise exception 'Selection not found';
  end if;

  -- Lock order: game (share) -> prop (share) -> profile (update).
  select * into v_game from public.games where id = v_game_id for share;
  if v_game.status <> 'scheduled' or clock_timestamp() >= v_game.starts_at then
    raise exception 'Betting is closed for this game';
  end if;

  if v_prop_id is not null then
    select status into v_prop_status from public.props where id = v_prop_id for share;
    if v_prop_status <> 'open' then
      raise exception 'Betting is closed for this prop';
    end if;
  end if;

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
-- settle_game: now settles only the winner market. Props are settled separately.
------------------------------------------------------------------------
create or replace function public.settle_game(p_game_id uuid, p_home_score integer, p_away_score integer)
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

  select id into v_winner from public.outcomes
  where game_id = p_game_id and prop_id is null and kind = v_kind;

  if v_winner is null then
    perform public._refund_bets(p_game_id, null, false);
    v_result := 'refunded';
  else
    for r in
      select b.id, b.user_id, b.potential_payout, b.outcome_id
      from public.bets b
      join public.outcomes o on o.id = b.outcome_id
      where b.game_id = p_game_id and b.status = 'pending' and o.prop_id is null
      order by b.user_id, b.id
      for update of b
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
-- void_game: refunds every pending bet on the game, props included.
------------------------------------------------------------------------
create or replace function public.void_game(p_game_id uuid)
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

  perform public._refund_bets(p_game_id, null, true);
  update public.props set status = 'void', settled_at = now() where game_id = p_game_id and status = 'open';
  update public.games set status = 'void', settled_at = now() where id = p_game_id;
end;
$$;

drop function public._refund_game_bets(uuid);

------------------------------------------------------------------------
-- Props admin functions
------------------------------------------------------------------------
create function public.create_prop(
  p_game_id uuid, p_player text, p_stat text, p_threshold integer,
  p_yes_odds numeric, p_no_odds numeric)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_game  public.games%rowtype;
  v_id    uuid;
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_player is null or length(trim(p_player)) = 0 or p_stat is null or length(trim(p_stat)) = 0 then
    raise exception 'Player and stat are required';
  end if;
  if p_threshold is null or p_threshold < 1 then
    raise exception 'The number must be a whole number of 1 or more';
  end if;
  if p_yes_odds is null or p_no_odds is null or p_yes_odds <= 1 or p_no_odds <= 1 then
    raise exception 'Odds must be greater than 1';
  end if;

  select * into v_game from public.games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found';
  end if;
  if v_game.status <> 'scheduled' or clock_timestamp() >= v_game.starts_at then
    raise exception 'Props can only be added before the game starts';
  end if;

  insert into public.props (game_id, player, stat, threshold)
  values (p_game_id, trim(p_player), trim(p_stat), p_threshold)
  returning id into v_id;

  insert into public.outcomes (game_id, prop_id, kind, odds)
  values (p_game_id, v_id, 'yes', p_yes_odds), (p_game_id, v_id, 'no', p_no_odds);

  return v_id;
end;
$$;

create function public.update_prop(p_prop_id uuid, p_yes_odds numeric, p_no_odds numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_game_id  uuid;
  v_game     public.games%rowtype;
  v_prop     public.props%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_yes_odds is null or p_no_odds is null or p_yes_odds <= 1 or p_no_odds <= 1 then
    raise exception 'Odds must be greater than 1';
  end if;

  select game_id into v_game_id from public.props where id = p_prop_id;
  if v_game_id is null then
    raise exception 'Prop not found';
  end if;
  select * into v_game from public.games where id = v_game_id for share;
  select * into v_prop from public.props where id = p_prop_id for update;

  if v_prop.status <> 'open' or v_game.status <> 'scheduled' or clock_timestamp() >= v_game.starts_at then
    raise exception 'Game has already started or finished and can no longer be edited';
  end if;

  -- Existing bets keep the odds stored on the bet row.
  update public.outcomes set odds = p_yes_odds where prop_id = p_prop_id and kind = 'yes';
  update public.outcomes set odds = p_no_odds where prop_id = p_prop_id and kind = 'no';
end;
$$;

create function public.settle_prop(p_prop_id uuid, p_value integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_game_id  uuid;
  v_game     public.games%rowtype;
  v_prop     public.props%rowtype;
  v_kind     text;
  v_winner   uuid;
  r          record;
  v_balance  bigint;
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_value is null or p_value < 0 then
    raise exception 'The stat must be a whole number of 0 or more';
  end if;

  select game_id into v_game_id from public.props where id = p_prop_id;
  if v_game_id is null then
    raise exception 'Prop not found';
  end if;
  -- Share lock on the game blocks a concurrent void_game; the prop row lock makes a
  -- second concurrent settle wait, then see status <> 'open'.
  select * into v_game from public.games where id = v_game_id for share;
  select * into v_prop from public.props where id = p_prop_id for update;

  if v_prop.status <> 'open' then
    raise exception 'Prop has already been %', v_prop.status;
  end if;
  if clock_timestamp() < v_game.starts_at then
    raise exception 'Game has not started yet';
  end if;

  v_kind := case when p_value >= v_prop.threshold then 'yes' else 'no' end;
  select id into v_winner from public.outcomes where prop_id = p_prop_id and kind = v_kind;

  for r in
    select b.id, b.user_id, b.potential_payout, b.outcome_id
    from public.bets b
    join public.outcomes o on o.id = b.outcome_id
    where o.prop_id = p_prop_id and b.status = 'pending'
    order by b.user_id, b.id
    for update of b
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

  update public.props set status = 'settled', result_value = p_value, settled_at = now() where id = p_prop_id;
  return jsonb_build_object('result', v_kind);
end;
$$;

create function public.void_prop(p_prop_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_game_id  uuid;
  v_prop     public.props%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select game_id into v_game_id from public.props where id = p_prop_id;
  if v_game_id is null then
    raise exception 'Prop not found';
  end if;
  perform 1 from public.games where id = v_game_id for share;
  select * into v_prop from public.props where id = p_prop_id for update;

  if v_prop.status <> 'open' then
    raise exception 'Prop has already been %', v_prop.status;
  end if;

  perform public._refund_bets(v_game_id, p_prop_id, false);
  update public.props set status = 'void', settled_at = now() where id = p_prop_id;
end;
$$;

------------------------------------------------------------------------
-- Privileges
------------------------------------------------------------------------
revoke execute on function
  public._refund_bets(uuid, uuid, boolean),
  public.create_prop(uuid, text, text, integer, numeric, numeric),
  public.update_prop(uuid, numeric, numeric),
  public.settle_prop(uuid, integer),
  public.void_prop(uuid)
from public, anon, authenticated;

grant execute on function
  public.create_prop(uuid, text, text, integer, numeric, numeric),
  public.update_prop(uuid, numeric, numeric),
  public.settle_prop(uuid, integer),
  public.void_prop(uuid)
to authenticated;
-- public._refund_bets is internal only: no grants.

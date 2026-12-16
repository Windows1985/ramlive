-- ramlive: parlays. 2-8 picks on one ticket; every pick must win.
-- Combined odds = the exact product of each pick's odds (stored per leg when placed).
-- A pick that is voided or refunded counts as 1x: the parlay pays on the remaining picks.
-- If every pick is refunded, the stake is refunded.

------------------------------------------------------------------------
-- Tables
------------------------------------------------------------------------
create table public.parlays (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles (id) on delete cascade,
  stake             bigint not null check (stake > 0),
  odds              numeric not null check (odds > 1 and odds <= 1000),
  potential_payout  bigint not null check (potential_payout >= stake),
  payout            bigint check (payout >= 0),
  status            text not null default 'pending' check (status in ('pending', 'won', 'lost', 'refunded')),
  created_at        timestamptz not null default now(),
  settled_at        timestamptz
);
create index parlays_user_id_idx on public.parlays (user_id, created_at desc);

create table public.parlay_legs (
  id          uuid primary key default gen_random_uuid(),
  parlay_id   uuid not null references public.parlays (id) on delete cascade,
  outcome_id  uuid not null,
  game_id     uuid not null,
  odds        numeric(8,2) not null check (odds > 1),
  status      text not null default 'pending' check (status in ('pending', 'won', 'lost', 'refunded')),
  settled_at  timestamptz,
  constraint parlay_legs_outcome_fkey foreign key (outcome_id, game_id) references public.outcomes (id, game_id),
  unique (parlay_id, outcome_id)
);
create index parlay_legs_parlay_id_idx on public.parlay_legs (parlay_id);
create index parlay_legs_game_id_idx on public.parlay_legs (game_id) where status = 'pending';
create index parlay_legs_outcome_id_idx on public.parlay_legs (outcome_id);

alter table public.transactions add column parlay_id uuid references public.parlays (id);
alter table public.transactions add constraint transactions_one_ticket check (bet_id is null or parlay_id is null);
create index transactions_parlay_id_idx on public.transactions (parlay_id);

alter table public.parlays     enable row level security;
alter table public.parlay_legs enable row level security;
revoke all on public.parlays, public.parlay_legs from public, anon, authenticated;
grant select on public.parlays, public.parlay_legs to authenticated;

create policy "read own parlays" on public.parlays
  for select to authenticated using (user_id = (select auth.uid()));
create policy "read own parlay legs" on public.parlay_legs
  for select to authenticated using (
    exists (select 1 from public.parlays p where p.id = parlay_id and p.user_id = (select auth.uid())));

------------------------------------------------------------------------
-- place_parlay(outcome ids, odds the user saw for each, stake)
------------------------------------------------------------------------
create function public.place_parlay(p_outcome_ids uuid[], p_seen_odds numeric[], p_stake bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_n          integer := coalesce(cardinality(p_outcome_ids), 0);
  v_game       record;
  v_prop       record;
  v_leg        record;
  v_changed    boolean := false;
  v_current    jsonb := '{}'::jsonb;
  v_odds       numeric := 1;
  v_balance    bigint;
  v_payout     bigint;
  v_parlay_id  uuid;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if p_stake is null or p_stake <= 0 then
    raise exception 'Stake must be a whole number greater than 0';
  end if;
  if v_n < 2 or v_n > 8 then
    raise exception 'A parlay needs 2 to 8 picks';
  end if;
  if coalesce(cardinality(p_seen_odds), 0) <> v_n or array_position(p_outcome_ids, null) is not null
     or array_position(p_seen_odds, null) is not null then
    raise exception 'Odds are required for every pick';
  end if;
  if (select count(distinct x) from unnest(p_outcome_ids) x) <> v_n then
    raise exception 'Each pick can only be added once';
  end if;
  if (select count(*) from public.outcomes where id = any (p_outcome_ids)) <> v_n then
    raise exception 'Selection not found';
  end if;
  -- One pick per market: the game winner (per game) or a prop.
  if (select count(distinct (game_id, coalesce(prop_id, game_id))) from public.outcomes
      where id = any (p_outcome_ids)) <> v_n then
    raise exception 'Only one pick per market is allowed in a parlay';
  end if;

  -- Lock order: games (share, by id) -> props (share, by id) -> profile (update).
  for v_game in
    select g.id, g.status, g.starts_at from public.games g
    where g.id in (select game_id from public.outcomes where id = any (p_outcome_ids))
    order by g.id
    for share
  loop
    if v_game.status <> 'scheduled' or clock_timestamp() >= v_game.starts_at then
      raise exception 'Betting is closed for a game in this parlay';
    end if;
  end loop;

  for v_prop in
    select p.id, p.status from public.props p
    where p.id in (select prop_id from public.outcomes where id = any (p_outcome_ids))
    order by p.id
    for share
  loop
    if v_prop.status <> 'open' then
      raise exception 'Betting is closed for a prop in this parlay';
    end if;
  end loop;

  for v_leg in
    select o.id, o.odds, s.seen
    from unnest(p_outcome_ids, p_seen_odds) as s (id, seen)
    join public.outcomes o on o.id = s.id
  loop
    v_current := v_current || jsonb_build_object(v_leg.id::text, v_leg.odds);
    if v_leg.odds <> v_leg.seen then
      v_changed := true;
    end if;
    v_odds := v_odds * v_leg.odds;
  end loop;

  if v_changed then
    raise exception 'ODDS_CHANGED' using detail = v_current::text,
      hint = 'The odds have changed. Review the new odds and try again.';
  end if;
  if v_odds > 1000 then
    raise exception 'Combined odds can be at most 1000x. Remove a pick.';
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

  insert into public.parlays (user_id, stake, odds, potential_payout)
  values (v_uid, p_stake, v_odds, v_payout)
  returning id into v_parlay_id;

  insert into public.parlay_legs (parlay_id, outcome_id, game_id, odds)
  select v_parlay_id, o.id, o.game_id, o.odds
  from public.outcomes o where o.id = any (p_outcome_ids);

  insert into public.transactions (user_id, amount, balance_after, kind, parlay_id)
  values (v_uid, -p_stake, v_balance, 'bet', v_parlay_id);

  return jsonb_build_object('parlay_id', v_parlay_id, 'balance', v_balance,
                            'odds', v_odds, 'potential_payout', v_payout);
end;
$$;

------------------------------------------------------------------------
-- Internal: settle a parlay once its legs allow it. Caller holds the settlement lock.
------------------------------------------------------------------------
create function public._finish_parlay(p_parlay_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parlay   public.parlays%rowtype;
  v_leg      record;
  v_odds     numeric := 1;
  v_won      integer := 0;
  v_payout   bigint;
  v_balance  bigint;
begin
  select * into v_parlay from public.parlays where id = p_parlay_id for update;
  if v_parlay.status <> 'pending' then
    return;
  end if;

  if exists (select 1 from public.parlay_legs where parlay_id = p_parlay_id and status = 'lost') then
    update public.parlays set status = 'lost', payout = 0, settled_at = now() where id = p_parlay_id;
    return;
  end if;
  if exists (select 1 from public.parlay_legs where parlay_id = p_parlay_id and status = 'pending') then
    return;
  end if;

  for v_leg in select odds from public.parlay_legs where parlay_id = p_parlay_id and status = 'won' loop
    v_odds := v_odds * v_leg.odds;
    v_won := v_won + 1;
  end loop;

  if v_won = 0 then
    update public.profiles set balance = balance + v_parlay.stake where id = v_parlay.user_id
      returning balance into v_balance;
    update public.parlays set status = 'refunded', payout = v_parlay.stake, settled_at = now() where id = p_parlay_id;
    insert into public.transactions (user_id, amount, balance_after, kind, parlay_id)
    values (v_parlay.user_id, v_parlay.stake, v_balance, 'refund', p_parlay_id);
  else
    v_payout := floor(v_parlay.stake * v_odds)::bigint;
    update public.profiles set balance = balance + v_payout where id = v_parlay.user_id
      returning balance into v_balance;
    update public.parlays set status = 'won', payout = v_payout, settled_at = now() where id = p_parlay_id;
    insert into public.transactions (user_id, amount, balance_after, kind, parlay_id)
    values (v_parlay.user_id, v_payout, v_balance, 'payout', p_parlay_id);
  end if;
end;
$$;

------------------------------------------------------------------------
-- Internal: resolve pending legs on one market (winner market when p_prop_id is null)
-- or on the whole game (p_all). p_winner null = refund those legs.
------------------------------------------------------------------------
create function public._resolve_parlay_legs(p_game_id uuid, p_prop_id uuid, p_all boolean, p_winner uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids  uuid[];
  v_id   uuid;
begin
  select coalesce(array_agg(distinct l.parlay_id order by l.parlay_id), '{}') into v_ids
  from public.parlay_legs l
  join public.outcomes o on o.id = l.outcome_id
  where l.game_id = p_game_id and l.status = 'pending'
    and (p_all or o.prop_id is not distinct from p_prop_id);

  if cardinality(v_ids) = 0 then
    return;
  end if;

  perform 1 from public.parlays where id = any (v_ids) order by id for update;

  update public.parlay_legs l
     set status = case when p_winner is null then 'refunded'
                       when l.outcome_id = p_winner then 'won'
                       else 'lost' end,
         settled_at = now()
    from public.outcomes o
   where o.id = l.outcome_id and l.game_id = p_game_id and l.status = 'pending'
     and (p_all or o.prop_id is not distinct from p_prop_id);

  foreach v_id in array v_ids loop
    perform public._finish_parlay(v_id);
  end loop;
end;
$$;

------------------------------------------------------------------------
-- Settlement functions, now resolving parlay legs too. Every settlement takes one
-- transaction-level advisory lock first, so settlements run one at a time and can
-- never deadlock on each other's profile/parlay rows.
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

  perform pg_advisory_xact_lock(7215001);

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

  perform public._resolve_parlay_legs(p_game_id, null, false, v_winner);

  update public.games
     set status = 'settled', home_score = p_home_score, away_score = p_away_score, settled_at = now()
   where id = p_game_id;

  return jsonb_build_object('result', v_result);
end;
$$;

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

  perform pg_advisory_xact_lock(7215001);

  select * into v_game from public.games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found';
  end if;
  if v_game.status <> 'scheduled' then
    raise exception 'Game has already been %', v_game.status;
  end if;

  perform public._refund_bets(p_game_id, null, true);
  perform public._resolve_parlay_legs(p_game_id, null, true, null);
  update public.props set status = 'void', settled_at = now() where game_id = p_game_id and status = 'open';
  update public.games set status = 'void', settled_at = now() where id = p_game_id;
end;
$$;

create or replace function public.settle_prop(p_prop_id uuid, p_value integer)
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

  perform pg_advisory_xact_lock(7215001);

  select game_id into v_game_id from public.props where id = p_prop_id;
  if v_game_id is null then
    raise exception 'Prop not found';
  end if;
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

  perform public._resolve_parlay_legs(v_game_id, p_prop_id, false, v_winner);

  update public.props set status = 'settled', result_value = p_value, settled_at = now() where id = p_prop_id;
  return jsonb_build_object('result', v_kind);
end;
$$;

create or replace function public.void_prop(p_prop_id uuid)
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

  perform pg_advisory_xact_lock(7215001);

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
  perform public._resolve_parlay_legs(v_game_id, p_prop_id, false, null);
  update public.props set status = 'void', settled_at = now() where id = p_prop_id;
end;
$$;

------------------------------------------------------------------------
-- Privileges
------------------------------------------------------------------------
revoke execute on function
  public.place_parlay(uuid[], numeric[], bigint),
  public._finish_parlay(uuid),
  public._resolve_parlay_legs(uuid, uuid, boolean, uuid)
from public, anon, authenticated;

grant execute on function public.place_parlay(uuid[], numeric[], bigint) to authenticated;
-- _finish_parlay and _resolve_parlay_legs are internal only: no grants.

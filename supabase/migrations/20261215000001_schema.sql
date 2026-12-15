-- ramlive: tables
-- Coins are integers (bigint). Odds are numeric(8,2) and > 1. All times are timestamptz (stored in UTC).

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  balance     bigint not null default 0 check (balance >= 0),
  created_at  timestamptz not null default now()
);
create unique index profiles_username_lower_key on public.profiles (lower(username));

create table public.admins (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table public.games (
  id          uuid primary key default gen_random_uuid(),
  sport       text not null check (length(trim(sport)) between 1 and 50),
  league      text not null check (length(trim(league)) between 1 and 80),
  home_team   text not null check (length(trim(home_team)) between 1 and 80),
  away_team   text not null check (length(trim(away_team)) between 1 and 80),
  starts_at   timestamptz not null,
  status      text not null default 'scheduled' check (status in ('scheduled', 'settled', 'void')),
  home_score  integer check (home_score >= 0),
  away_score  integer check (away_score >= 0),
  settled_at  timestamptz,
  created_at  timestamptz not null default now(),
  check (lower(home_team) <> lower(away_team)),
  check (status <> 'settled' or (home_score is not null and away_score is not null))
);
create index games_starts_at_idx on public.games (starts_at);

create table public.outcomes (
  id       uuid primary key default gen_random_uuid(),
  game_id  uuid not null references public.games (id) on delete cascade,
  kind     text not null check (kind in ('home', 'away', 'draw')),
  odds     numeric(8,2) not null check (odds > 1 and odds <= 1000),
  unique (game_id, kind),
  unique (id, game_id)
);

create table public.bets (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles (id) on delete cascade,
  game_id           uuid not null references public.games (id),
  outcome_id        uuid not null references public.outcomes (id),
  stake             bigint not null check (stake > 0),
  odds              numeric(8,2) not null check (odds > 1),
  potential_payout  bigint not null check (potential_payout >= stake),
  status            text not null default 'pending' check (status in ('pending', 'won', 'lost', 'refunded')),
  created_at        timestamptz not null default now(),
  settled_at        timestamptz,
  foreign key (outcome_id, game_id) references public.outcomes (id, game_id)
);
create index bets_user_id_idx on public.bets (user_id, created_at desc);
create index bets_game_id_idx on public.bets (game_id);
create index bets_outcome_id_idx on public.bets (outcome_id);

create table public.transactions (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  amount         bigint not null check (amount <> 0),
  balance_after  bigint not null check (balance_after >= 0),
  kind           text not null check (kind in ('signup', 'bet', 'payout', 'refund', 'admin_adjust')),
  bet_id         uuid references public.bets (id),
  reason         text,
  created_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  check (kind <> 'admin_adjust' or (reason is not null and length(trim(reason)) > 0))
);
create index transactions_user_id_idx on public.transactions (user_id, created_at desc);
create index transactions_bet_id_idx on public.transactions (bet_id);
create index transactions_created_by_idx on public.transactions (created_by);

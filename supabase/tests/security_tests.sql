-- Security and correctness tests. Run via supabase/tests/run_local.sh (local Postgres only).
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;
\o /dev/null

-- Test helpers (not SECURITY DEFINER: they run with the caller's privileges).
create schema tests;
grant usage on schema tests to anon, authenticated;
create function tests.throws(p_sql text, p_like text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not ilike p_like then
      raise exception 'FAIL: expected error like "%", got "%" for: %', p_like, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'FAIL: expected error like "%" but it succeeded: %', p_like, p_sql;
end $$;
create function tests.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FAIL: %', p_msg; end if;
end $$;
grant execute on all functions in schema tests to anon, authenticated;

\set alice a0000000-0000-0000-0000-000000000001
\set bob   b0000000-0000-0000-0000-000000000002
\set carol c0000000-0000-0000-0000-000000000003

\echo '--- signup trigger'
insert into auth.users (id, email, raw_user_meta_data) values
  (:'alice', 'alice@example.com', '{"username":"alice"}'),
  (:'bob',   'bob@example.com',   '{"username":"Bob_1"}'),
  (:'carol', 'carol@example.com', '{"username":"carol"}');
insert into public.admins (user_id) values (:'alice');
select tests.ok((select balance from public.profiles where id = :'bob') = 1000, 'starting balance 1000');
select tests.ok((select count(*) from public.transactions where user_id = :'bob' and kind = 'signup' and amount = 1000) = 1, 'signup tx logged');
select tests.throws($$insert into auth.users (email, raw_user_meta_data) values ('x@example.com', '{"username":"BOB_1"}')$$, '%duplicate key%');
select tests.throws($$insert into auth.users (email, raw_user_meta_data) values ('y@example.com', '{"username":"a b"}')$$, '%Username must be%');
select tests.throws($$insert into auth.users (email, raw_user_meta_data) values ('z@example.com', '{}')$$, '%Username must be%');

\echo '--- anon has no access'
set role anon;
select tests.throws('select * from public.profiles', '%permission denied%');
select tests.throws('select * from public.games', '%permission denied%');
select tests.throws('select * from public.bets', '%permission denied%');
select tests.throws($$select public.place_bet(gen_random_uuid(), 10, 2)$$, '%permission denied%');
select tests.throws('select * from public.get_leaderboard()', '%permission denied%');
select tests.ok(public.username_available('nobody_here'), 'anon can check username availability');
select tests.ok(not public.username_available('ALICE'), 'username check is case-insensitive');
reset role;

\echo '--- admin creates games'
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select public.create_game('Football', 'Premier League', 'Reds', 'Blues', now() + interval '1 day', 2.15, 3.40, 3.10) as g1 \gset
select public.create_game('Basketball', 'NBA', 'Hawks', 'Owls', now() + interval '1 day', 1.50, 2.60) as g2 \gset
select public.create_game('Football', 'Serie A', 'Lions', 'Tigers', now() + interval '1 day', 2.00, 2.00) as g3 \gset
select public.create_game('Football', 'La Liga', 'Suns', 'Moons', now() + interval '1 day', 1.90, 2.10, 3.00) as g4 \gset
select tests.throws($$select public.create_game('F','L','A','B', now() - interval '1 minute', 2, 2)$$, '%must be in the future%');
select tests.throws($$select public.create_game('F','L','A','B', now() + interval '1 day', 1, 2)$$, '%greater than 1%');
select tests.throws($$select public.create_game('F','L','A','a', now() + interval '1 day', 2, 2)$$, '%check constraint%');
reset role;
select id as g1_home from public.outcomes where game_id = :'g1' and kind = 'home' \gset
select id as g1_away from public.outcomes where game_id = :'g1' and kind = 'away' \gset
select id as g1_draw from public.outcomes where game_id = :'g1' and kind = 'draw' \gset
select id as g2_home from public.outcomes where game_id = :'g2' and kind = 'home' \gset
select id as g3_home from public.outcomes where game_id = :'g3' and kind = 'home' \gset
select id as g3_away from public.outcomes where game_id = :'g3' and kind = 'away' \gset
select id as g4_draw from public.outcomes where game_id = :'g4' and kind = 'draw' \gset
select id as g4_home from public.outcomes where game_id = :'g4' and kind = 'home' \gset

\echo '--- non-admin calling admin functions directly'
set role authenticated;
set request.jwt.claim.sub = 'b0000000-0000-0000-0000-000000000002';
select tests.ok(not public.is_admin(), 'bob is not admin');
select tests.throws($$select public.create_game('F','L','A','B', now() + interval '1 day', 2, 2)$$, 'Not authorized');
select tests.throws(format($$select public.update_game(%L, now() + interval '2 days', 5, 5, 5)$$, :'g1'), 'Not authorized');
select tests.throws(format($$select public.settle_game(%L, 1, 0)$$, :'g1'), 'Not authorized');
select tests.throws(format($$select public.void_game(%L)$$, :'g1'), 'Not authorized');
select tests.throws(format($$select public.adjust_balance(%L, 100000, 'gift')$$, :'bob'), 'Not authorized');
select tests.throws($$select * from public.admin_list_users()$$, 'Not authorized');
select tests.throws(format($$select public._refund_bets(%L, null, true)$$, :'g1'), '%permission denied%');

\echo '--- clients cannot write tables directly'
select tests.throws(format($$update public.profiles set balance = 999999 where id = %L$$, :'bob'), '%permission denied%');
select tests.throws(format($$insert into public.bets (user_id, game_id, outcome_id, stake, odds, potential_payout) values (%L, %L, %L, 1, 2, 2)$$, :'bob', :'g1', :'g1_home'), '%permission denied%');
select tests.throws($$insert into public.games (sport, league, home_team, away_team, starts_at) values ('a','b','c','d', now())$$, '%permission denied%');
select tests.throws($$update public.outcomes set odds = 50$$, '%permission denied%');
select tests.throws(format($$insert into public.transactions (user_id, amount, balance_after, kind) values (%L, 5000, 6000, 'payout')$$, :'bob'), '%permission denied%');
select tests.throws(format($$insert into public.admins (user_id) values (%L)$$, :'bob'), '%permission denied%');
select tests.throws($$select * from public.admins$$, '%permission denied%');
select tests.throws($$delete from public.bets$$, '%permission denied%');
select tests.throws($$update public.games set status = 'void'$$, '%permission denied%');

\echo '--- bad stakes, overspending, changed odds'
select tests.throws(format($$select public.place_bet(%L, -50, 2.15)$$, :'g1_home'), '%greater than 0%');
select tests.throws(format($$select public.place_bet(%L, 0, 2.15)$$, :'g1_home'), '%greater than 0%');
select tests.throws(format($$select public.place_bet(%L, 1001, 2.15)$$, :'g1_home'), 'Insufficient balance');
select tests.throws(format($$select public.place_bet(%L, 10, 2.50)$$, :'g1_home'), 'ODDS_CHANGED');
select tests.throws(format($$select public.place_bet(%L, 10, 2.15)$$, gen_random_uuid()), 'Selection not found');

\echo '--- valid bets, payouts round down'
select tests.ok((public.place_bet(:'g1_home', 333, 2.15) ->> 'potential_payout')::bigint = 715, '333 x 2.15 = 715.95 -> 715');
select tests.ok((public.place_bet(:'g1_home', 667, 2.1500) ->> 'balance')::bigint = 0, 'can stake whole balance; 2.1500 == 2.15');
select tests.throws(format($$select public.place_bet(%L, 1, 2.15)$$, :'g1_home'), 'Insufficient balance');
select tests.ok((select balance from public.profiles where id = auth.uid()) = 0, 'bob balance is 0');

\echo '--- RLS: users see only their own rows'
set request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000003';
select public.place_bet(:'g1_away', 100, 3.40);
select public.place_bet(:'g1_draw', 50, 3.10);
select public.place_bet(:'g2_home', 100, 1.50);
select public.place_bet(:'g3_home', 100, 2.00);
select public.place_bet(:'g3_away', 100, 2.00);
select public.place_bet(:'g4_draw', 100, 3.00);
select public.place_bet(:'g4_home', 100, 1.90);
select tests.ok((select count(*) from public.bets) = 7, 'carol sees only her 7 bets');
select tests.ok((select count(*) from public.transactions where user_id <> auth.uid()) = 0, 'carol sees no one else''s transactions');
select tests.ok((select count(*) from public.profiles) = 1, 'carol sees only her profile');
select tests.ok((select count(*) from public.get_leaderboard()) = 3, 'leaderboard lists everyone');
reset role;
select tests.ok((select string_agg(parameter_name, ',' order by ordinal_position) from information_schema.parameters
                 where specific_name like 'get_leaderboard%' and parameter_mode = 'OUT') = 'username,balance',
                'leaderboard exposes only username and balance');

\echo '--- odds change keeps old bets, rejects stale odds'
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select public.update_game(:'g1', now() + interval '2 days', 1.80, 4.00, 3.30);
select tests.throws(format($$select public.update_game(%L, now() + interval '2 days', 1.8, 4, null)$$, :'g1'), '%Draw odds are required%');
select tests.throws(format($$select public.update_game(%L, now() + interval '2 days', 1.8, 4, 3)$$, :'g2'), '%does not offer a draw%');
set request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000003';
select tests.throws(format($$select public.place_bet(%L, 10, 3.40)$$, :'g1_away'), 'ODDS_CHANGED');
reset role;
select tests.ok((select bool_and(odds = 2.15 and potential_payout in (715, 1434)) from public.bets where user_id = :'bob'), 'bob''s bets kept 2.15');
-- check the error detail carries the new odds
do $$
declare v_detail text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', 'c0000000-0000-0000-0000-000000000003', true);
  begin
    perform public.place_bet((select o.id from public.outcomes o join public.games g on g.id = o.game_id
                               where g.home_team = 'Reds' and kind = 'away'), 10, 3.40);
  exception when others then get stacked diagnostics v_detail = pg_exception_detail;
  end;
  perform tests.ok(v_detail = '4.00', 'ODDS_CHANGED detail returns new odds, got ' || coalesce(v_detail, 'null'));
end $$;

\echo '--- betting closes at start time (database clock)'
update public.games set starts_at = now() - interval '1 second' where id in (:'g1', :'g3', :'g4');
set role authenticated;
set request.jwt.claim.sub = 'c0000000-0000-0000-0000-000000000003';
select tests.throws(format($$select public.place_bet(%L, 10, 4.00)$$, :'g1_away'), 'Betting is closed%');
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select tests.throws(format($$select public.update_game(%L, now() + interval '2 days', 2, 2, 2)$$, :'g1'), '%can no longer be edited%');
select tests.throws(format($$select public.settle_game(%L, 1, 0)$$, :'g2'), 'Game has not started yet');

\echo '--- settlement'
select tests.throws(format($$select public.settle_game(%L, -1, 0)$$, :'g1'), 'Scores must be%');
select tests.ok(public.settle_game(:'g1', 2, 1) ->> 'result' = 'home', 'home win');
select tests.throws(format($$select public.settle_game(%L, 2, 1)$$, :'g1'), 'Game has already been settled');
select tests.throws(format($$select public.void_game(%L)$$, :'g1'), 'Game has already been settled');
reset role;
select tests.ok((select balance from public.profiles where id = :'bob') = 715 + 1434, 'bob paid 2149');
select tests.ok((select count(*) from public.bets where game_id = :'g1' and status = 'lost') = 2, 'carol lost 2 bets');
select tests.ok((select count(*) from public.transactions where kind = 'payout' and user_id = :'bob') = 2, 'payout txs logged');

\echo '--- tied game without draw refunds everything'
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select tests.ok(public.settle_game(:'g3', 1, 1) ->> 'result' = 'refunded', 'tie without draw -> refunded');
\echo '--- tied game with draw: draw bets win'
select tests.ok(public.settle_game(:'g4', 0, 0) ->> 'result' = 'draw', 'tie with draw -> draw');
\echo '--- void'
select public.void_game(:'g2');
select tests.throws(format($$select public.void_game(%L)$$, :'g2'), 'Game has already been void');
select tests.throws(format($$select public.settle_game(%L, 1, 0)$$, :'g2'), 'Game has already been void');
reset role;
select tests.ok((select bool_and(status = 'refunded') from public.bets where game_id in (:'g2', :'g3')), 'g2/g3 bets refunded');
select tests.ok((select status from public.bets where outcome_id = :'g4_draw') = 'won', 'draw bet won');
select tests.ok((select status from public.bets where outcome_id = :'g4_home') = 'lost', 'home bet lost on draw');
-- carol: 1000 - 650 staked; refunds 100+100+100; draw payout 300
select tests.ok((select balance from public.profiles where id = :'carol') = 1000 - 650 + 300 + 300, 'carol balance 950');

\echo '--- adjust_balance'
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select tests.throws(format($$select public.adjust_balance(%L, 50, '  ')$$, :'carol'), 'A reason is required');
select tests.throws(format($$select public.adjust_balance(%L, 50, null)$$, :'carol'), 'A reason is required');
select tests.throws(format($$select public.adjust_balance(%L, -951, 'too much')$$, :'carol'), 'Balance cannot go below zero%');
select tests.throws(format($$select public.adjust_balance(%L, 0, 'zero')$$, :'carol'), '%non-zero%');
select tests.ok(public.adjust_balance(:'carol', -950, 'cleanup') = 0, 'can adjust down to exactly 0');
select tests.ok(public.adjust_balance(:'carol', 25, 'goodwill') = 25, 'credit');
select tests.ok((select count(*) from public.admin_list_users()) = 3, 'admin lists users');
reset role;
select tests.ok((select count(*) from public.transactions where kind = 'admin_adjust' and reason is not null and created_by = :'alice') = 2, 'adjustments logged with reason and admin');

\echo '--- player props'
reset role;
select balance as bob_start from public.profiles where id = :'bob' \gset
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select public.create_game('Basketball', 'NBA', 'Kings', 'Jets', now() + interval '1 day', 1.50, 2.50) as g5 \gset
select public.create_game('Basketball', 'NBA', 'Suns2', 'Stars', now() + interval '1 day', 1.90, 1.90) as g6 \gset
select public.create_prop(:'g5', 'J. Smith', 'rebounds', 10, 1.80, 2.00) as p1 \gset
select public.create_prop(:'g5', 'K. Lee', 'blocks', 3, 3.00, 1.40) as p2 \gset
select public.create_prop(:'g6', 'M. Cruz', 'points', 25, 2.20, 1.65) as p3 \gset
select public.create_prop(:'g6', 'M. Cruz', 'assists', 8, 2.50, 1.50) as p4 \gset
select tests.throws(format($$select public.create_prop(%L, 'X', 'points', 0, 2, 2)$$, :'g5'), '%1 or more%');
select tests.throws(format($$select public.create_prop(%L, 'X', 'points', 5, 1, 2)$$, :'g5'), '%greater than 1%');
select tests.throws(format($$select public.create_prop(%L, '  ', 'points', 5, 2, 2)$$, :'g5'), '%required%');
select tests.throws(format($$select public.create_prop(%L, 'X', 'points', 5, 2, 2)$$, :'g1'), 'Props can only be added before the game starts');
reset role;
select id as g5_home from public.outcomes where game_id = :'g5' and prop_id is null and kind = 'home' \gset
select id as g6_home from public.outcomes where game_id = :'g6' and prop_id is null and kind = 'home' \gset
select id as p1_yes from public.outcomes where prop_id = :'p1' and kind = 'yes' \gset
select id as p1_no from public.outcomes where prop_id = :'p1' and kind = 'no' \gset
select id as p2_yes from public.outcomes where prop_id = :'p2' and kind = 'yes' \gset
select id as p3_yes from public.outcomes where prop_id = :'p3' and kind = 'yes' \gset
select id as p4_yes from public.outcomes where prop_id = :'p4' and kind = 'yes' \gset
-- a prop outcome must sit on the prop's own game (composite FK)
insert into public.props (game_id, player, stat, threshold) values (:'g6', 'FK test', 'points', 1) returning id as pfk \gset
select tests.throws(format($$insert into public.outcomes (game_id, prop_id, kind, odds) values (%L, %L, 'yes', 2)$$, :'g1', :'pfk'), '%foreign key%');
delete from public.props where id = :'pfk';
select tests.throws(format($$insert into public.outcomes (game_id, kind, odds) values (%L, 'yes', 2)$$, :'g5'), '%outcomes_kind_check%');

set role authenticated;
set request.jwt.claim.sub = 'b0000000-0000-0000-0000-000000000002';
select tests.throws(format($$select public.create_prop(%L, 'X', 'points', 5, 2, 2)$$, :'g5'), 'Not authorized');
select tests.throws(format($$select public.update_prop(%L, 5, 5)$$, :'p1'), 'Not authorized');
select tests.throws(format($$select public.settle_prop(%L, 99)$$, :'p1'), 'Not authorized');
select tests.throws(format($$select public.void_prop(%L)$$, :'p1'), 'Not authorized');
select tests.throws($$insert into public.props (game_id, player, stat, threshold) values (gen_random_uuid(), 'a', 'b', 1)$$, '%permission denied%');
select tests.throws($$update public.props set status = 'void'$$, '%permission denied%');
select tests.ok((select count(*) from public.props) = 4, 'users can read props');
select tests.throws(format($$select public.place_bet(%L, 100, 2.50)$$, :'p1_yes'), 'ODDS_CHANGED');
select public.place_bet(:'g5_home', 100, 1.50);
select public.place_bet(:'p1_yes', 100, 1.80);
select public.place_bet(:'p1_no', 50, 2.00);
select public.place_bet(:'p2_yes', 100, 3.00);
select public.place_bet(:'g6_home', 40, 1.90);
select public.place_bet(:'p3_yes', 60, 2.20);
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select public.place_bet(:'p1_no', 100, 2.00);

\echo '--- prop odds change keeps old bets'
select public.update_prop(:'p1', 1.60, 2.30);
select tests.throws(format($$select public.update_prop(%L, 1, 2)$$, :'p1'), '%greater than 1%');
set request.jwt.claim.sub = 'b0000000-0000-0000-0000-000000000002';
select tests.throws(format($$select public.place_bet(%L, 10, 1.80)$$, :'p1_yes'), 'ODDS_CHANGED');
reset role;
select tests.ok((select odds from public.bets where outcome_id = :'p1_yes' and user_id = :'bob') = 1.80, 'bob''s prop bet kept 1.80');

\echo '--- voided prop closes betting'
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select public.void_prop(:'p4');
set request.jwt.claim.sub = 'b0000000-0000-0000-0000-000000000002';
select tests.throws(format($$select public.place_bet(%L, 10, 2.50)$$, :'p4_yes'), 'Betting is closed for this prop');

\echo '--- prop betting and editing close at start'
reset role;
update public.games set starts_at = now() - interval '1 second' where id = :'g5';
set role authenticated;
select tests.throws(format($$select public.place_bet(%L, 10, 1.60)$$, :'p1_yes'), 'Betting is closed%');
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select tests.throws(format($$select public.update_prop(%L, 2, 2)$$, :'p1'), '%can no longer be edited%');
select tests.throws(format($$select public.create_prop(%L, 'X', 'points', 5, 2, 2)$$, :'g5'), 'Props can only be added before the game starts');
select tests.throws(format($$select public.settle_prop(%L, 5)$$, :'p3'), 'Game has not started yet');

\echo '--- settle_game leaves props pending'
select public.settle_game(:'g5', 3, 1);
reset role;
select tests.ok((select count(*) from public.bets b join public.outcomes o on o.id = b.outcome_id
                 where o.prop_id is not null and b.game_id = :'g5' and b.status = 'pending') = 4, 'prop bets still pending after settle_game');
select tests.ok((select status from public.bets where outcome_id = :'g5_home') = 'won', 'winner-market bet settled');

\echo '--- settle_prop / void_prop'
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select tests.throws(format($$select public.settle_prop(%L, -1)$$, :'p1'), '%0 or more%');
select tests.ok(public.settle_prop(:'p1', 10) ->> 'result' = 'yes', 'exactly the threshold (10) -> Yes');
select tests.throws(format($$select public.settle_prop(%L, 3)$$, :'p1'), 'Prop has already been settled');
select tests.throws(format($$select public.void_prop(%L)$$, :'p1'), 'Prop has already been settled');
select public.void_prop(:'p2');
select tests.throws(format($$select public.void_prop(%L)$$, :'p2'), 'Prop has already been void');
select tests.throws(format($$select public.settle_prop(%L, 9)$$, :'p2'), 'Prop has already been void');
\echo '--- void_game refunds props too'
select public.void_game(:'g6');
reset role;
select tests.ok((select status from public.props where id = :'p3') = 'void', 'void_game voids open props');
select tests.ok((select status from public.bets where outcome_id = :'p3_yes') = 'refunded', 'prop bet refunded on void_game');
select tests.ok((select status from public.bets where outcome_id = :'p1_yes' and user_id = :'bob') = 'won', 'p1 yes won');
select tests.ok((select bool_and(status = 'lost') from public.bets where outcome_id = :'p1_no'), 'p1 no lost');
select tests.ok((select status from public.bets where outcome_id = :'p2_yes') = 'refunded', 'p2 refunded');
-- bob: -350 staked on g5, +150 (g5 home) +180 (p1 yes) +100 (p2 refund); g6 net 0
select tests.ok((select balance from public.profiles where id = :'bob') = :bob_start + 80, 'bob prop balance math');

\echo '--- parlays: setup'
\set erin e0000000-0000-0000-0000-000000000005
reset role;
insert into auth.users (id, email, raw_user_meta_data) values (:'erin', 'erin@example.com', '{"username":"erin"}');
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select public.create_game('Soccer', 'PL', 'PA1', 'PA2', now() + interval '1 day', 2.00, 2.00, 3.00) as pa \gset
select public.create_game('Soccer', 'PL', 'PB1', 'PB2', now() + interval '1 day', 1.50, 3.00) as pb \gset
select public.create_game('Soccer', 'PL', 'PG1', 'PG2', now() + interval '1 day', 2.00, 2.00) as pg \gset
select public.create_game('Soccer', 'PL', 'PK1', 'PK2', now() + interval '1 day', 2.00, 2.00) as pk \gset
select public.create_game('Soccer', 'PL', 'PD1', 'PD2', now() + interval '1 day', 40.00, 1.02) as pd \gset
select public.create_game('Soccer', 'PL', 'PE1', 'PE2', now() + interval '1 day', 40.00, 1.02) as pe \gset
select public.create_game('Soccer', 'PL', 'PH1', 'PH2', now() + interval '1 day', 1.33, 3.00) as ph \gset
select public.create_game('Soccer', 'PL', 'PI1', 'PI2', now() + interval '1 day', 1.33, 3.00) as pi \gset
select public.create_game('Soccer', 'PL', 'PJ1', 'PJ2', now() + interval '1 day', 1.33, 3.00) as pj \gset
select public.create_game('Soccer', 'PL', 'PF1', 'PF2', now() + interval '1 day', 2.00, 2.00) as pf \gset
select public.create_prop(:'pa', 'Q. Ace', 'goals', 1, 2.50, 1.50) as pp1 \gset
select public.create_prop(:'pg', 'Q. Bee', 'goals', 1, 2.00, 1.80) as pp2 \gset
select public.create_prop(:'pk', 'Q. Cee', 'goals', 1, 2.00, 1.80) as pp3 \gset
select public.create_prop(:'pf', 'Q. Dee', 'goals', 1, 2.00, 1.80) as pp4 \gset
reset role;
select id as pa_home from public.outcomes where game_id = :'pa' and prop_id is null and kind = 'home' \gset
select id as pa_away from public.outcomes where game_id = :'pa' and prop_id is null and kind = 'away' \gset
select id as pb_home from public.outcomes where game_id = :'pb' and prop_id is null and kind = 'home' \gset
select id as pg_home from public.outcomes where game_id = :'pg' and prop_id is null and kind = 'home' \gset
select id as pk_home from public.outcomes where game_id = :'pk' and prop_id is null and kind = 'home' \gset
select id as pd_home from public.outcomes where game_id = :'pd' and prop_id is null and kind = 'home' \gset
select id as pe_home from public.outcomes where game_id = :'pe' and prop_id is null and kind = 'home' \gset
select id as ph_home from public.outcomes where game_id = :'ph' and prop_id is null and kind = 'home' \gset
select id as pi_home from public.outcomes where game_id = :'pi' and prop_id is null and kind = 'home' \gset
select id as pj_home from public.outcomes where game_id = :'pj' and prop_id is null and kind = 'home' \gset
select id as pf_home from public.outcomes where game_id = :'pf' and prop_id is null and kind = 'home' \gset
select id as pp1_yes from public.outcomes where prop_id = :'pp1' and kind = 'yes' \gset
select id as pp1_no from public.outcomes where prop_id = :'pp1' and kind = 'no' \gset
select id as pp2_yes from public.outcomes where prop_id = :'pp2' and kind = 'yes' \gset
select id as pp3_yes from public.outcomes where prop_id = :'pp3' and kind = 'yes' \gset
select id as pp4_yes from public.outcomes where prop_id = :'pp4' and kind = 'yes' \gset

\echo '--- parlays: access'
set role anon;
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2, 1.5], 10)$$, :'pa_home', :'pb_home'), '%permission denied%');
select tests.throws('select * from public.parlays', '%permission denied%');
reset role;
set role authenticated;
set request.jwt.claim.sub = 'e0000000-0000-0000-0000-000000000005';
select tests.throws(format($$insert into public.parlays (user_id, stake, odds, potential_payout) values (%L, 1, 2, 2)$$, :'erin'), '%permission denied%');
select tests.throws($$update public.parlays set status = 'won'$$, '%permission denied%');
select tests.throws($$delete from public.parlay_legs$$, '%permission denied%');
select tests.throws($$select public._finish_parlay(gen_random_uuid())$$, '%permission denied%');
select tests.throws(format($$select public._resolve_parlay_legs(%L, null, true, null)$$, :'pa'), '%permission denied%');

\echo '--- parlays: validation'
select tests.throws(format($$select public.place_parlay(array[%L]::uuid[], array[2], 10)$$, :'pa_home'), 'A parlay needs 2 to 8 picks');
select tests.throws(format($$select public.place_parlay(array_fill(%L::uuid, array[9]), array_fill(2::numeric, array[9]), 10)$$, :'pa_home'), 'A parlay needs 2 to 8 picks');
select tests.throws($$select public.place_parlay(null, null, 10)$$, 'A parlay needs 2 to 8 picks');
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2, 1.5], 0)$$, :'pa_home', :'pb_home'), '%greater than 0%');
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2], 10)$$, :'pa_home', :'pb_home'), 'Odds are required for every pick');
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2, null], 10)$$, :'pa_home', :'pb_home'), 'Odds are required for every pick');
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2, 2], 10)$$, :'pa_home', :'pa_home'), 'Each pick can only be added once');
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2, 2], 10)$$, :'pa_home', gen_random_uuid()), 'Selection not found');
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2, 2], 10)$$, :'pa_home', :'pa_away'), 'Only one pick per market%');
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2.5, 1.5], 10)$$, :'pp1_yes', :'pp1_no'), 'Only one pick per market%');
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2, 1.4], 10)$$, :'pa_home', :'pb_home'), 'ODDS_CHANGED');
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[40, 40], 10)$$, :'pd_home', :'pe_home'), 'Combined odds can be at most 1000x%');
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2, 1.5], 1001)$$, :'pa_home', :'pb_home'), 'Insufficient balance');
-- ODDS_CHANGED detail maps each pick to its current odds
select set_config('t.pa_home', :'pa_home', false), set_config('t.pb_home', :'pb_home', false);
do $$
declare v_detail text;
begin
  perform public.place_parlay(array[current_setting('t.pa_home')::uuid, current_setting('t.pb_home')::uuid], array[2, 9], 10);
  raise exception 'FAIL: stale parlay odds accepted';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  get stacked diagnostics v_detail = pg_exception_detail;
  perform tests.ok((v_detail::jsonb ->> current_setting('t.pb_home'))::numeric = 1.50, 'ODDS_CHANGED detail has the current odds');
end $$;

\echo '--- parlays: placing'
select public.place_parlay(array[:'pa_home', :'pb_home']::uuid[], array[2, 1.5], 100) as r1 \gset
select tests.ok((:'r1'::jsonb ->> 'potential_payout')::bigint = 300, 'P1 100 x 2 x 1.5 -> 300');
select public.place_parlay(array[:'pa_away', :'pb_home']::uuid[], array[2, 1.5], 100) as r2 \gset
select tests.ok((:'r2'::jsonb ->> 'balance')::bigint = 800, 'P2 placed, balance 800');
select public.place_parlay(array[:'pa_home', :'pp1_yes']::uuid[], array[2, 2.5], 10) as r3 \gset
select public.place_parlay(array[:'pg_home', :'pp2_yes']::uuid[], array[2, 2], 50) as r4 \gset
select public.place_parlay(array[:'pk_home', :'pp3_yes']::uuid[], array[2, 2], 20) as r6 \gset
select :'r1'::jsonb ->> 'parlay_id' as q1, :'r2'::jsonb ->> 'parlay_id' as q2, :'r3'::jsonb ->> 'parlay_id' as q3,
       :'r4'::jsonb ->> 'parlay_id' as q4, :'r6'::jsonb ->> 'parlay_id' as q6 \gset
select tests.ok((public.place_parlay(array[:'ph_home', :'pi_home', :'pj_home']::uuid[], array[1.33, 1.33, 1.33], 7) ->> 'potential_payout')::bigint = 16,
                'P5 7 x 1.33^3 = 16.47 -> 16');
select tests.ok((select odds from public.parlays where stake = 7) = 2.352637, 'exact combined odds stored');
select tests.ok((select count(*) from public.parlays) = 6, 'erin sees her 6 parlays');
select tests.ok((select count(*) from public.parlay_legs) = 13, 'erin sees her 13 legs');
select tests.ok((select count(*) from public.transactions where kind = 'bet' and parlay_id is not null) = 6, 'each parlay logged a bet transaction');
select tests.ok((select balance from public.profiles where id = auth.uid()) = 1000 - 287, 'erin balance after staking 287');

\echo '--- parlays: closed picks are rejected'
reset role;
update public.games set starts_at = now() - interval '1 second' where id = :'pf';
set role authenticated;
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2, 2], 10)$$, :'pf_home', :'pa_home'), 'Betting is closed for a game in this parlay');
reset role;
update public.games set starts_at = now() + interval '1 day' where id = :'pf';
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select public.void_prop(:'pp4');
set request.jwt.claim.sub = 'e0000000-0000-0000-0000-000000000005';
select tests.throws(format($$select public.place_parlay(array[%L, %L]::uuid[], array[2, 2], 10)$$, :'pp4_yes', :'pa_home'), 'Betting is closed for a prop in this parlay');

\echo '--- parlays: RLS'
set request.jwt.claim.sub = 'b0000000-0000-0000-0000-000000000002';
select tests.ok((select count(*) from public.parlays) = 0, 'bob sees no parlays');
select tests.ok((select count(*) from public.parlay_legs) = 0, 'bob sees no parlay legs');

\echo '--- parlays: settlement'
reset role;
update public.games set starts_at = now() - interval '1 second' where id in (:'pa', :'pb', :'pg', :'pk');
set role authenticated;
set request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000001';
select public.settle_game(:'pa', 2, 1);
reset role;
select tests.ok((select status from public.parlays where id = :'q1') = 'pending', 'P1 waits for the other leg');
select tests.ok((select status from public.parlays where id = :'q2') = 'lost', 'P2 lost as soon as one leg lost');
set role authenticated;
select public.settle_game(:'pb', 1, 0);
select public.void_prop(:'pp1');
select public.settle_game(:'pg', 1, 1);   -- tie, no draw offered -> leg refunded
select public.void_prop(:'pp2');
select public.void_game(:'pk');
reset role;
select tests.ok((select status || ':' || payout from public.parlays where id = :'q1') = 'won:300', 'P1 won 300');
select tests.ok((select status || ':' || payout from public.parlays where id = :'q2') = 'lost:0', 'P2 still lost, nothing paid');
select tests.ok((select status from public.parlay_legs where parlay_id = :'q2' and outcome_id = :'pb_home') = 'won', 'later legs still resolve for display');
select tests.ok((select status || ':' || payout from public.parlays where id = :'q3') = 'won:20', 'P3 voided prop counts as 1x: 10 x 2 = 20');
select tests.ok((select status || ':' || payout from public.parlays where id = :'q4') = 'refunded:50', 'P4 all legs refunded -> stake back');
select tests.ok((select string_agg(status, ',' order by status) from public.parlay_legs where parlay_id = :'q4') = 'refunded,refunded', 'P4 legs refunded (tie without draw, void prop)');
select tests.ok((select status || ':' || payout from public.parlays where id = :'q6') = 'refunded:20', 'P6 void_game refunds');
select tests.ok((select status from public.parlays where stake = 7) = 'pending', 'P5 still pending');
select tests.ok((select balance from public.profiles where id = :'erin') = 1000 - 287 + 300 + 20 + 50 + 20, 'erin balance after settlement');
select tests.ok((select count(*) from public.transactions where parlay_id is not null and kind in ('payout', 'refund')) = 4, 'one credit per settled-and-paid parlay');
select tests.ok(not exists (select 1 from public.transactions where bet_id is not null and parlay_id is not null), 'no transaction on two tickets');

\echo '--- ledger invariant: every balance equals the sum of its transactions'
select tests.ok(not exists (
  select 1 from public.profiles p
  where p.balance <> (select coalesce(sum(amount), 0) from public.transactions t where t.user_id = p.id)
), 'balances match transaction ledger');
select tests.ok(not exists (select 1 from public.profiles where balance < 0), 'no negative balances');

\echo 'security_tests.sql: PASSED'

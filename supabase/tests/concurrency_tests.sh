#!/usr/bin/env bash
# Concurrency tests: real parallel sessions. Usage: concurrency_tests.sh <db>
set -uo pipefail
DB=$1
PSQL="psql -X -q -t -A -v ON_ERROR_STOP=1 -d $DB"
DAVE=d0000000-0000-0000-0000-000000000004
ALICE=a0000000-0000-0000-0000-000000000001
fail() { echo "FAIL: $*"; exit 1; }

$PSQL -c "insert into auth.users (id, email, raw_user_meta_data) values ('$DAVE', 'dave@example.com', '{\"username\":\"dave\"}')"
G5=$($PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$ALICE';
  select public.create_game('Tennis','ATP','Ann','Bea', now() + interval '1 hour', 2.00, 2.00); commit;" | grep -E '^[0-9a-f-]{36}$')
O5=$($PSQL -c "select id from public.outcomes where game_id = '$G5' and kind = 'home'")

echo "--- 10 simultaneous 200-coin bets from a 1000-coin balance"
TMP=$(mktemp -d)
for i in $(seq 1 10); do
  ( $PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$DAVE';
      select public.place_bet('$O5', 200, 2.00); select pg_sleep(0.5); commit;" >"$TMP/$i.out" 2>&1 && echo ok >"$TMP/$i.res" || echo err >"$TMP/$i.res" ) &
done
wait
OK=$(cat "$TMP"/*.res | grep -c ok); ERR=$(grep -l 'Insufficient balance' "$TMP"/*.out | wc -l)
BAL=$($PSQL -c "select balance from public.profiles where id = '$DAVE'")
BETS=$($PSQL -c "select count(*) from public.bets where user_id = '$DAVE'")
echo "succeeded=$OK insufficient=$ERR balance=$BAL bets=$BETS"
[ "$OK" = 5 ] && [ "$ERR" = 5 ] && [ "$BAL" = 0 ] && [ "$BETS" = 5 ] || fail "double spend protection"

echo "--- two simultaneous settle_game calls"
$PSQL -c "update public.games set starts_at = now() - interval '1 second' where id = '$G5'"
for i in 1 2; do
  ( $PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$ALICE';
      select public.settle_game('$G5', 2, 0); select pg_sleep(0.5); commit;" >"$TMP/s$i.out" 2>&1 && echo ok >"$TMP/s$i.res" || echo err >"$TMP/s$i.res" ) &
done
wait
OK=$(cat "$TMP"/s*.res | grep -c ok); DUP=$(grep -l 'already been settled' "$TMP"/s*.out | wc -l)
BAL=$($PSQL -c "select balance from public.profiles where id = '$DAVE'")
PAYOUTS=$($PSQL -c "select count(*) from public.transactions where user_id = '$DAVE' and kind = 'payout'")
echo "succeeded=$OK rejected=$DUP balance=$BAL payouts=$PAYOUTS"
[ "$OK" = 1 ] && [ "$DUP" = 1 ] && [ "$BAL" = 2000 ] && [ "$PAYOUTS" = 5 ] || fail "double settlement"

echo "--- simultaneous void + settle on the same game"
G6=$($PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$ALICE';
  select public.create_game('Tennis','ATP','Cat','Dee', now() + interval '1 hour', 3.00, 1.40); commit;" | grep -E '^[0-9a-f-]{36}$')
O6=$($PSQL -c "select id from public.outcomes where game_id = '$G6' and kind = 'home'")
$PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$DAVE'; select public.place_bet('$O6', 500, 3.00); commit;" >/dev/null
$PSQL -c "update public.games set starts_at = now() - interval '1 second' where id = '$G6'"
( $PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$ALICE'; select public.void_game('$G6'); select pg_sleep(0.5); commit;" >"$TMP/v.out" 2>&1 ) &
( $PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$ALICE'; select public.settle_game('$G6', 1, 0); select pg_sleep(0.5); commit;" >"$TMP/w.out" 2>&1 ) &
wait
BAL=$($PSQL -c "select balance from public.profiles where id = '$DAVE'")
CREDITS=$($PSQL -c "select count(*) from public.transactions t join public.bets b on b.id = t.bet_id where b.game_id = '$G6' and t.amount > 0")
echo "balance=$BAL credits=$CREDITS"
[ "$CREDITS" = 1 ] && { [ "$BAL" = 2000 ] || [ "$BAL" = 3000 ]; } || fail "void/settle race"

echo "--- five simultaneous settle_prop calls"
G7=$($PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$ALICE';
  select public.create_game('Basketball','NBA','Elks','Foxes', now() + interval '1 hour', 1.80, 2.00); commit;" | grep -E '^[0-9a-f-]{36}$')
P7=$($PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$ALICE';
  select public.create_prop('$G7', 'A. Ray', 'rebounds', 8, 2.00, 1.80); commit;" | grep -E '^[0-9a-f-]{36}$')
Y7=$($PSQL -c "select id from public.outcomes where prop_id = '$P7' and kind = 'yes'")
$PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$DAVE'; select public.place_bet('$Y7', 300, 2.00); commit;" >/dev/null
BEFORE=$($PSQL -c "select balance from public.profiles where id = '$DAVE'")
$PSQL -c "update public.games set starts_at = now() - interval '1 second' where id = '$G7'"
for i in 1 2 3 4 5; do
  ( $PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$ALICE';
      select public.settle_prop('$P7', 9); select pg_sleep(0.3); commit;" >"$TMP/p$i.out" 2>&1 && echo ok >"$TMP/p$i.res" || echo err >"$TMP/p$i.res" ) &
done
wait
OK=$(cat "$TMP"/p*.res | grep -c ok)
AFTER=$($PSQL -c "select balance from public.profiles where id = '$DAVE'")
echo "succeeded=$OK balance $BEFORE -> $AFTER"
[ "$OK" = 1 ] && [ "$AFTER" = $((BEFORE + 600)) ] || fail "double prop settlement"

echo "--- parlays: 8 simultaneous 250-coin parlays from a 1000-coin balance, then racing settlements"
FRANK=f0000000-0000-0000-0000-000000000006
$PSQL -c "insert into auth.users (id, email, raw_user_meta_data) values ('$FRANK', 'frank@example.com', '{\"username\":\"frank\"}')"
mk() { $PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$ALICE';
  select public.create_game('Soccer','PL','$1','$2', now() + interval '1 hour', 2.00, 2.00); commit;" | grep -E '^[0-9a-f-]{36}$'; }
GA=$(mk Ha Hb); GB=$(mk Hc Hd)
OA=$($PSQL -c "select id from public.outcomes where game_id = '$GA' and kind = 'home'")
OB=$($PSQL -c "select id from public.outcomes where game_id = '$GB' and kind = 'home'")
for i in $(seq 1 8); do
  ( $PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$FRANK';
      select public.place_parlay(array['$OA','$OB']::uuid[], array[2,2], 250); select pg_sleep(0.3); commit;" >"$TMP/q$i.out" 2>&1 && echo ok >"$TMP/q$i.res" || echo err >"$TMP/q$i.res" ) &
done
wait
OK=$(cat "$TMP"/q*.res | grep -c ok)
BAL=$($PSQL -c "select balance from public.profiles where id = '$FRANK'")
echo "succeeded=$OK balance=$BAL"
[ "$OK" = 4 ] && [ "$BAL" = 0 ] || fail "parlay double spend"
$PSQL -c "update public.games set starts_at = now() - interval '1 second' where id in ('$GA', '$GB')"
for g in $GA $GA $GB $GB; do
  ( $PSQL -c "begin; set local role authenticated; set local request.jwt.claim.sub = '$ALICE';
      select public.settle_game('$g', 1, 0); select pg_sleep(0.2); commit;" >/dev/null 2>&1 ) &
done
wait
BAL=$($PSQL -c "select balance from public.profiles where id = '$FRANK'")
PAID=$($PSQL -c "select count(*) from public.transactions where user_id = '$FRANK' and kind = 'payout'")
WON=$($PSQL -c "select count(*) from public.parlays where user_id = '$FRANK' and status = 'won'")
echo "balance=$BAL payouts=$PAID won=$WON"
[ "$BAL" = 4000 ] && [ "$PAID" = 4 ] && [ "$WON" = 4 ] || fail "parlay settlement race"

LEDGER=$($PSQL -c "select count(*) from public.profiles p where p.balance <> (select coalesce(sum(amount),0) from public.transactions t where t.user_id = p.id)")
[ "$LEDGER" = 0 ] || fail "ledger mismatch"
rm -rf "$TMP"
echo "concurrency_tests.sh: PASSED"

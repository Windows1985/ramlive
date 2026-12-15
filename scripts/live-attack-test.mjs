// Calls the live API the way a malicious browser could, using only the publishable key.
// Usage: node scripts/live-attack-test.mjs <email> <password>   (a NON-admin account)
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(readFileSync(new URL('../.env.production', import.meta.url), 'utf8')
  .split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => l.split(/=(.*)/s).slice(0, 2)));
const [email, password] = process.argv.slice(2);
const anon = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const user = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });

let failures = 0;
function expectBlocked(name, { error, data, count }) {
  if (error && /fetch failed|NetworkError/i.test(error.message)) throw new Error(`Network failure in "${name}": ${error.message}`);
  const blocked = Boolean(error) || (Array.isArray(data) && data.length === 0) || count === 0;
  console.log(`${blocked ? 'PASS' : 'FAIL'}  ${name}${error ? `  (${error.message})` : ''}`);
  if (!blocked) failures++;
}
function expectOk(name, cond, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`);
  if (!cond) failures++;
}

// --- anon (logged out)
expectBlocked('anon: read profiles', await anon.from('profiles').select('*'));
expectBlocked('anon: read games', await anon.from('games').select('*'));
expectBlocked('anon: place_bet', await anon.rpc('place_bet', { p_outcome_id: crypto.randomUUID(), p_stake: 1, p_seen_odds: 2 }));
expectBlocked('anon: leaderboard', await anon.rpc('get_leaderboard'));

// --- signed-in non-admin
const { data: auth, error: authErr } = await user.auth.signInWithPassword({ email, password });
if (authErr) throw authErr;
const uid = auth.user.id;
const { data: me } = await user.from('profiles').select('balance').eq('id', uid).single();

expectBlocked('user: update own balance', await user.from('profiles').update({ balance: 999999 }).eq('id', uid).select());
expectBlocked('user: insert transaction', await user.from('transactions').insert({ user_id: uid, amount: 5000, balance_after: 6000, kind: 'payout' }));
expectBlocked('user: insert game', await user.from('games').insert({ sport: 'x', league: 'y', home_team: 'a', away_team: 'b', starts_at: new Date().toISOString() }));
expectBlocked('user: update outcomes', await user.from('outcomes').update({ odds: 999 }).neq('kind', 'zzz').select());
expectBlocked('user: insert bet', await user.from('bets').insert({ user_id: uid, game_id: crypto.randomUUID(), outcome_id: crypto.randomUUID(), stake: 1, odds: 2, potential_payout: 2 }));
expectBlocked('user: make self admin', await user.from('admins').insert({ user_id: uid }));
expectBlocked('user: read admins', await user.from('admins').select('*'));
expectBlocked('user: delete games', await user.from('games').delete().neq('sport', 'zzz').select());
expectBlocked('user: rpc create_game', await user.rpc('create_game', { p_sport: 'x', p_league: 'y', p_home_team: 'a', p_away_team: 'b', p_starts_at: new Date(Date.now() + 864e5).toISOString(), p_home_odds: 2, p_away_odds: 2 }));
expectBlocked('user: rpc adjust_balance', await user.rpc('adjust_balance', { p_user_id: uid, p_amount: 100000, p_reason: 'free money' }));
expectBlocked('user: rpc settle_game', await user.rpc('settle_game', { p_game_id: crypto.randomUUID(), p_home_score: 1, p_away_score: 0 }));
expectBlocked('user: rpc void_game', await user.rpc('void_game', { p_game_id: crypto.randomUUID() }));
expectBlocked('user: rpc update_game', await user.rpc('update_game', { p_game_id: crypto.randomUUID(), p_starts_at: new Date().toISOString(), p_home_odds: 2, p_away_odds: 2 }));
expectBlocked('user: rpc admin_list_users', await user.rpc('admin_list_users'));
expectBlocked('user: rpc _refund_bets', await user.rpc('_refund_bets', { p_game_id: crypto.randomUUID(), p_prop_id: null, p_all: true }));
expectBlocked('user: rpc create_prop', await user.rpc('create_prop', { p_game_id: crypto.randomUUID(), p_player: 'x', p_stat: 'points', p_threshold: 1, p_yes_odds: 2, p_no_odds: 2 }));
expectBlocked('user: rpc update_prop', await user.rpc('update_prop', { p_prop_id: crypto.randomUUID(), p_yes_odds: 9, p_no_odds: 9 }));
expectBlocked('user: rpc settle_prop', await user.rpc('settle_prop', { p_prop_id: crypto.randomUUID(), p_value: 99 }));
expectBlocked('user: rpc void_prop', await user.rpc('void_prop', { p_prop_id: crypto.randomUUID() }));
expectBlocked('user: insert prop', await user.from('props').insert({ game_id: crypto.randomUUID(), player: 'x', stat: 'y', threshold: 1 }));
expectBlocked('user: update props', await user.from('props').update({ status: 'void' }).neq('stat', 'zzz').select());

const profiles = await user.from('profiles').select('id');
expectOk('user: sees only own profile', profiles.data?.length === 1 && profiles.data[0].id === uid);
const others = await user.from('transactions').select('id').neq('user_id', uid);
expectOk('user: sees no other users\' transactions', others.data?.length === 0);
const lb = await user.rpc('get_leaderboard');
expectOk('leaderboard: only username + balance', lb.data?.length > 0 && lb.data.every((r) => Object.keys(r).sort().join() === 'balance,username'),
  JSON.stringify(lb.data?.[0]));

// Betting attacks on a real open game, if one exists
const { data: games } = await user.from('games').select('id, outcomes(id, odds)').eq('status', 'scheduled').gt('starts_at', new Date().toISOString()).limit(1);
if (games?.length) {
  const o = games[0].outcomes[0];
  expectBlocked('bet: negative stake', await user.rpc('place_bet', { p_outcome_id: o.id, p_stake: -100, p_seen_odds: o.odds }));
  expectBlocked('bet: zero stake', await user.rpc('place_bet', { p_outcome_id: o.id, p_stake: 0, p_seen_odds: o.odds }));
  expectBlocked('bet: fractional stake', await user.rpc('place_bet', { p_outcome_id: o.id, p_stake: 1.5, p_seen_odds: o.odds }));
  expectBlocked('bet: overspend', await user.rpc('place_bet', { p_outcome_id: o.id, p_stake: me.balance + 1, p_seen_odds: o.odds }));
  const fake = await user.rpc('place_bet', { p_outcome_id: o.id, p_stake: 1, p_seen_odds: 999 });
  expectOk('bet: fake better odds -> ODDS_CHANGED with real odds', fake.error?.message === 'ODDS_CHANGED' && Number(fake.error.details) === Number(o.odds),
    `(${fake.error?.message}, details=${fake.error?.details})`);
  // 10 simultaneous bets that together exceed the balance
  const { data: before } = await user.from('profiles').select('balance').eq('id', uid).single();
  const each = Math.floor(before.balance / 4) || 1;
  const results = await Promise.all(Array.from({ length: 10 }, () => user.rpc('place_bet', { p_outcome_id: o.id, p_stake: each, p_seen_odds: o.odds })));
  const ok = results.filter((r) => !r.error).length;
  const { data: after } = await user.from('profiles').select('balance').eq('id', uid).single();
  expectOk('bet: 10 simultaneous bets cannot overspend', after.balance >= 0 && after.balance === before.balance - ok * each,
    `(stake ${each} x ${ok} ok, ${before.balance} -> ${after.balance})`);
} else {
  console.log('SKIP  betting attacks: no open game');
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL LIVE ATTACK TESTS PASSED');
process.exit(failures ? 1 : 0);

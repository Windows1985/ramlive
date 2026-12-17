import { supabase } from './supabase';
import type { Bet, Game, Outcome, Parlay, Prop } from './types';

const OUTCOME_COLS = 'id, game_id, prop_id, kind, odds';

/** Games with their winner-market outcomes and player props. FK hints avoid ambiguous embeds. */
export const GAME_SELECT =
  'id, sport, league, home_team, away_team, starts_at, status, home_score, away_score, ' +
  `outcomes!outcomes_game_id_fkey(${OUTCOME_COLS}), ` +
  `props!props_game_id_fkey(id, game_id, player, stat, threshold, status, result_value, created_at, outcomes!outcomes_prop_id_fkey(${OUTCOME_COLS}))`;

type RawGame = Omit<Game, 'props'> & { props: Prop[] | null; outcomes: Outcome[] };

export function normalizeGames(rows: unknown): Game[] {
  return (rows as RawGame[]).map((g) => ({
    ...g,
    outcomes: g.outcomes.filter((o) => !o.prop_id),
    props: [...(g.props ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)),
  }));
}

/** Returns a copy of the games with one outcome's odds replaced, wherever it lives. */
export function withOdds(games: Game[], outcomeId: string, odds: number): Game[] {
  const fix = (os: Outcome[]) => os.map((o) => (o.id === outcomeId ? { ...o, odds } : o));
  return games.map((g) => ({
    ...g,
    outcomes: fix(g.outcomes),
    props: g.props.map((p) => ({ ...p, outcomes: fix(p.outcomes) })),
  }));
}

const PROP_COLS = 'player, stat, threshold, status, result_value';
const GAME_COLS = 'home_team, away_team, league, sport, starts_at, status, home_score, away_score';
const BET_SELECT =
  `id, stake, odds, potential_payout, status, created_at, settled_at, games(${GAME_COLS}), ` +
  `outcomes!bets_outcome_id_fkey(kind, prop_id, props!outcomes_prop_id_fkey(${PROP_COLS}))`;
const PARLAY_SELECT =
  `id, stake, odds, potential_payout, payout, status, created_at, settled_at, parlay_legs(id, odds, status, ` +
  `outcomes!parlay_legs_outcome_fkey(kind, prop_id, games!outcomes_game_id_fkey(${GAME_COLS}), props!outcomes_prop_id_fkey(${PROP_COLS})))`;

export type Ticket = ({ type: 'bet' } & Bet) | ({ type: 'parlay' } & Parlay);

/** The signed-in user's single bets and parlays, newest first (RLS limits rows to their own). */
export async function fetchTickets(opts: { settledOnly?: boolean } = {}): Promise<Ticket[]> {
  let bets = supabase.from('bets').select(BET_SELECT).order('created_at', { ascending: false });
  let parlays = supabase.from('parlays').select(PARLAY_SELECT).order('created_at', { ascending: false });
  if (opts.settledOnly) {
    bets = bets.neq('status', 'pending').limit(200);
    parlays = parlays.neq('status', 'pending').limit(200);
  }
  const [b, p] = await Promise.all([bets, parlays]);
  const err = b.error ?? p.error;
  if (err) throw err;
  const all: Ticket[] = [
    ...(b.data as unknown as Bet[]).map((x) => ({ type: 'bet' as const, ...x })),
    ...(p.data as unknown as Parlay[]).map((x) => ({ type: 'parlay' as const, ...x })),
  ];
  return all.sort((x, y) => y.created_at.localeCompare(x.created_at));
}

/** Coins a settled ticket paid back (0 for a loss or a pending ticket). */
export function credited(t: Ticket): number {
  if (t.status === 'pending' || t.status === 'lost') return 0;
  if (t.type === 'parlay') return t.payout ?? 0;
  return t.status === 'won' ? t.potential_payout : t.stake;
}

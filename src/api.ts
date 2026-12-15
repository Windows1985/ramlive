import type { Game, Outcome, Prop } from './types';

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

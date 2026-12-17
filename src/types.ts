export type OutcomeKind = 'home' | 'away' | 'draw' | 'yes' | 'no';

export interface Outcome {
  id: string;
  game_id: string;
  prop_id: string | null;
  kind: OutcomeKind;
  odds: number;
}

export type PropStatus = 'open' | 'settled' | 'void';

/** "Player: N+ stat" with Yes / No outcomes. */
export interface Prop {
  id: string;
  game_id: string;
  player: string;
  stat: string;
  threshold: number;
  status: PropStatus;
  result_value: number | null;
  created_at: string;
  outcomes: Outcome[];
}

export interface Game {
  id: string;
  sport: string;
  league: string;
  home_team: string;
  away_team: string;
  starts_at: string;
  status: 'scheduled' | 'settled' | 'void';
  home_score: number | null;
  away_score: number | null;
  /** Winner market only (home / away / draw). */
  outcomes: Outcome[];
  props: Prop[];
}

export type BetStatus = 'pending' | 'won' | 'lost' | 'refunded';

export interface Bet {
  id: string;
  stake: number;
  odds: number;
  potential_payout: number;
  status: BetStatus;
  created_at: string;
  settled_at: string | null;
  games: Pick<Game, 'home_team' | 'away_team' | 'league' | 'sport' | 'starts_at' | 'status' | 'home_score' | 'away_score'>;
  outcomes: Pick<Outcome, 'kind' | 'prop_id'> & {
    props: Pick<Prop, 'player' | 'stat' | 'threshold' | 'status' | 'result_value'> | null;
  };
}

export interface Selection {
  game: Game;
  outcome: Outcome;
  prop?: Prop;
}

/** A leg as read back for My Bets. */
export interface ParlayLeg {
  id: string;
  odds: number;
  status: BetStatus;
  outcomes: Pick<Outcome, 'kind' | 'prop_id'> & {
    games: Bet['games'];
    props: Bet['outcomes']['props'];
  };
}

export interface Parlay {
  id: string;
  stake: number;
  odds: number;
  potential_payout: number;
  payout: number | null;
  status: BetStatus;
  created_at: string;
  settled_at: string | null;
  parlay_legs: ParlayLeg[];
}

export type OutcomeKind = 'home' | 'away' | 'draw';

export interface Outcome {
  id: string;
  game_id: string;
  kind: OutcomeKind;
  odds: number;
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
  outcomes: Outcome[];
}

export type BetStatus = 'pending' | 'won' | 'lost' | 'refunded';

export interface Bet {
  id: string;
  stake: number;
  odds: number;
  potential_payout: number;
  status: BetStatus;
  created_at: string;
  games: Pick<Game, 'home_team' | 'away_team' | 'league' | 'sport' | 'starts_at' | 'status' | 'home_score' | 'away_score'>;
  outcomes: Pick<Outcome, 'kind'>;
}

export interface Selection {
  game: Game;
  outcome: Outcome;
}

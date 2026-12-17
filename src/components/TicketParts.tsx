import type { Bet, BetStatus, ParlayLeg } from '../types';
import { formatTime, oddsX, outcomeLabel, propLabel } from '../util';

/** "Final 2–1", "Final: 12 rebounds", "Prop void" or the start time. */
export function detail(g: Bet['games'], prop: Bet['outcomes']['props']): string {
  if (prop) {
    if (prop.status === 'settled') return `Final: ${prop.result_value} ${prop.stat}`;
    if (prop.status === 'void' || g.status === 'void') return 'Prop void';
    return formatTime(g.starts_at);
  }
  if (g.status === 'void') return 'Game void';
  if (g.status === 'settled' && g.home_score !== null) return `Final ${g.home_score}–${g.away_score}`;
  return formatTime(g.starts_at);
}

const LEG_STATUS: Record<BetStatus, string> = { pending: 'Pending', won: 'Won', lost: 'Lost', refunded: 'Void 1x' };

export function LegRow({ leg, style }: { leg: ParlayLeg; style?: React.CSSProperties }) {
  const g = leg.outcomes.games;
  const prop = leg.outcomes.props;
  return (
    <li className={`leg leg-${leg.status}`} style={style}>
      <div className="leg-text">
        <p className="leg-pick">{outcomeLabel(g, leg.outcomes.kind)}</p>
        {prop && <p className="slip-prop">{propLabel(prop)}</p>}
        <p className="muted small">{g.home_team} vs {g.away_team} · {detail(g, prop)}</p>
      </div>
      <span className="leg-odds">{oddsX(leg.odds)}</span>
      <span className={`leg-status leg-status-${leg.status}`}>{LEG_STATUS[leg.status]}</span>
    </li>
  );
}

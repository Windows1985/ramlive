import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase';
import type { Bet, BetStatus, Parlay, ParlayLeg } from '../types';
import { errorMessage, formatCoins, formatTime, oddsX, outcomeLabel, propLabel } from '../util';
import { Empty, ErrorState, Loading } from '../components/States';

const TABS: { key: BetStatus; label: string }[] = [
  { key: 'pending', label: 'Pending' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
  { key: 'refunded', label: 'Refunded' },
];

const PROP_COLS = 'player, stat, threshold, status, result_value';
const GAME_COLS = 'home_team, away_team, league, sport, starts_at, status, home_score, away_score';

type Ticket = ({ type: 'bet' } & Bet) | ({ type: 'parlay' } & Parlay);

/** "Final 2–1", "Final: 12 rebounds", "Prop void" or the start time. */
function detail(g: Bet['games'], prop: Bet['outcomes']['props']): string {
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

function LegRow({ leg }: { leg: ParlayLeg }) {
  const g = leg.outcomes.games;
  const prop = leg.outcomes.props;
  return (
    <li className="leg">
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

export default function MyBets() {
  const [bets, setBets] = useState<Ticket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<BetStatus>('pending');

  const load = useCallback(async () => {
    setError(null);
    // RLS returns only the signed-in user's bets and parlays.
    const [singles, parlays] = await Promise.all([
      supabase
        .from('bets')
        .select(`id, stake, odds, potential_payout, status, created_at, games(${GAME_COLS}), outcomes!bets_outcome_id_fkey(kind, prop_id, props!outcomes_prop_id_fkey(${PROP_COLS}))`)
        .order('created_at', { ascending: false }),
      supabase
        .from('parlays')
        .select(`id, stake, odds, potential_payout, payout, status, created_at, parlay_legs(id, odds, status, outcomes!parlay_legs_outcome_fkey(kind, prop_id, games!outcomes_game_id_fkey(${GAME_COLS}), props!outcomes_prop_id_fkey(${PROP_COLS})))`)
        .order('created_at', { ascending: false }),
    ]);
    const err = singles.error ?? parlays.error;
    if (err) {
      setError(errorMessage(err));
      return;
    }
    const all: Ticket[] = [
      ...(singles.data as unknown as Bet[]).map((b) => ({ type: 'bet' as const, ...b })),
      ...(parlays.data as unknown as Parlay[]).map((p) => ({ type: 'parlay' as const, ...p })),
    ];
    all.sort((a, b) => b.created_at.localeCompare(a.created_at));
    setBets(all);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = (bets ?? []).filter((b) => b.status === tab);
  const count = (s: BetStatus) => (bets ?? []).filter((b) => b.status === s).length;

  return (
    <section className="content narrow">
      <h1 className="page-title">My Bets</h1>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={`tab${tab === t.key ? ' active' : ''}`}
            onClick={() => setTab(t.key)}>
            {t.label}
            {bets && <span className="tab-count">{count(t.key)}</span>}
          </button>
        ))}
      </div>

      {error && <ErrorState message={error} onRetry={load} />}
      {!error && !bets && <Loading label="Loading bets…" />}
      {!error && bets && shown.length === 0 && (
        <Empty title={`No ${tab} bets`}>{tab === 'pending' ? 'Pick a game to place a bet.' : undefined}</Empty>
      )}

      <ul className="list">
        {shown.map((b) => {
          const paid = b.status === 'pending' ? b.potential_payout
            : b.type === 'parlay' ? (b.payout ?? 0)
            : b.status === 'won' ? b.potential_payout : b.status === 'refunded' ? b.stake : 0;
          const paidLabel = b.status === 'pending' ? 'Returns if won' : b.status === 'refunded' ? 'Refunded' : 'Paid out';
          const kv = (
            <dl className="kv kv-row">
              <div><dt>Stake</dt><dd>{formatCoins(b.stake)}</dd></div>
              <div><dt>Odds</dt><dd>{oddsX(b.odds)}</dd></div>
              <div><dt>{paidLabel}</dt><dd>{formatCoins(paid)}</dd></div>
            </dl>
          );
          if (b.type === 'parlay') {
            return (
              <li key={b.id} className="card">
                <div className="card-meta">
                  <span>Parlay · {b.parlay_legs.length} picks</span>
                  <span className={`badge badge-${b.status}`}>{b.status}</span>
                </div>
                <ul className="leg-list">
                  {b.parlay_legs.map((leg) => <LegRow key={leg.id} leg={leg} />)}
                </ul>
                {kv}
              </li>
            );
          }
          const g = b.games;
          const prop = b.outcomes.props;
          return (
            <li key={b.id} className="card">
              <div className="card-meta">
                <span>{g.league}</span>
                <span className={`badge badge-${b.status}`}>{b.status}</span>
              </div>
              <p className="slip-pick">{outcomeLabel(g, b.outcomes.kind)}</p>
              {prop && <p className="slip-prop">{propLabel(prop)}</p>}
              <p className="muted small">{g.home_team} vs {g.away_team} · {detail(g, prop)}</p>
              {kv}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

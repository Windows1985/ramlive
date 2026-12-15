import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase';
import type { Bet, BetStatus } from '../types';
import { errorMessage, formatCoins, formatOdds, formatTime, outcomeLabel, propLabel } from '../util';
import { Empty, ErrorState, Loading } from '../components/States';

const TABS: { key: BetStatus; label: string }[] = [
  { key: 'pending', label: 'Pending' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
  { key: 'refunded', label: 'Refunded' },
];

export default function MyBets() {
  const [bets, setBets] = useState<Bet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<BetStatus>('pending');

  const load = useCallback(async () => {
    setError(null);
    // RLS returns only the signed-in user's bets.
    const { data, error } = await supabase
      .from('bets')
      .select('id, stake, odds, potential_payout, status, created_at, games(home_team, away_team, league, sport, starts_at, status, home_score, away_score), outcomes!bets_outcome_id_fkey(kind, prop_id, props!outcomes_prop_id_fkey(player, stat, threshold, status, result_value))')
      .order('created_at', { ascending: false });
    if (error) setError(errorMessage(error));
    else setBets(data as unknown as Bet[]);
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
          const g = b.games;
          const prop = b.outcomes.props;
          const finished = g.status === 'settled' && g.home_score !== null;
          const detail = prop
            ? prop.status === 'settled'
              ? ` · Final: ${prop.result_value} ${prop.stat}`
              : prop.status === 'void' ? ' · Prop void' : ` · ${formatTime(g.starts_at)}`
            : finished ? ` · Final ${g.home_score}–${g.away_score}` : ` · ${formatTime(g.starts_at)}`;
          return (
            <li key={b.id} className="card">
              <div className="card-meta">
                <span>{g.league}</span>
                <span className={`badge badge-${b.status}`}>{b.status}</span>
              </div>
              <p className="slip-pick">{outcomeLabel(g, b.outcomes.kind)}</p>
              {prop && <p className="slip-prop">{propLabel(prop)}</p>}
              <p className="muted small">
                {g.home_team} vs {g.away_team}
                {detail}
                {g.status === 'void' ? ' · Game void' : ''}
              </p>
              <dl className="kv kv-row">
                <div><dt>Stake</dt><dd>{formatCoins(b.stake)}</dd></div>
                <div><dt>Odds</dt><dd>{formatOdds(b.odds)}</dd></div>
                <div>
                  <dt>{b.status === 'pending' ? 'Returns if won' : b.status === 'refunded' ? 'Refunded' : 'Paid out'}</dt>
                  <dd>
                    {formatCoins(b.status === 'won' || b.status === 'pending' ? b.potential_payout
                      : b.status === 'refunded' ? b.stake : 0)}
                  </dd>
                </div>
              </dl>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import type { BetStatus } from '../types';
import { credited, fetchTickets, type Ticket } from '../api';
import { LegRow, detail } from '../components/TicketParts';
import { sfx } from '../juice/audio';
import { winTier } from '../juice/Results';
import { errorMessage, formatCoins, oddsX, outcomeLabel, propLabel } from '../util';
import { Empty, ErrorState, Loading } from '../components/States';

const TABS: { key: BetStatus; label: string }[] = [
  { key: 'pending', label: 'Pending' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
  { key: 'refunded', label: 'Refunded' },
];

export default function MyBets() {
  const [bets, setBets] = useState<Ticket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<BetStatus>('pending');

  const load = useCallback(async () => {
    setError(null);
    try {
      setBets(await fetchTickets());
    } catch (err) {
      setError(errorMessage(err));
    }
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
            onClick={() => { if (tab !== t.key) sfx.tick(); setTab(t.key); }}>
            {t.label}
            {bets && <span className="tab-count" key={count(t.key)}>{count(t.key)}</span>}
          </button>
        ))}
      </div>

      {error && <ErrorState message={error} onRetry={load} />}
      {!error && !bets && <Loading label="Loading bets…" />}
      {!error && bets && shown.length === 0 && (
        <Empty title={`No ${tab} bets`}>{tab === 'pending' ? 'Pick a game to place a bet.' : undefined}</Empty>
      )}

      <ul className="list">
        {shown.map((b, bi) => {
          const paid = b.status === 'pending' ? b.potential_payout : credited(b);
          const cls = `card card-enter ticket-${b.status}${b.status === 'won' ? ` tier-${winTier(b)}` : ''}`;
          const delay = { animationDelay: `${Math.min(bi, 8) * 45}ms` };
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
              <li key={b.id} className={cls} style={delay}>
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
            <li key={b.id} className={cls} style={delay}>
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

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabase';
import type { Game, Selection } from '../types';
import { chanceFromOdds, errorMessage, formatOdds, formatTime, outcomeLabel, sortOutcomes } from '../util';
import BetSlip from '../components/BetSlip';
import { Empty, ErrorState, Loading } from '../components/States';

export default function Games() {
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sport, setSport] = useState('');
  const [league, setLeague] = useState('');
  const [selection, setSelection] = useState<Selection | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const { data, error } = await supabase
      .from('games')
      .select('id, sport, league, home_team, away_team, starts_at, status, home_score, away_score, outcomes(id, game_id, kind, odds)')
      .eq('status', 'scheduled')
      .gt('starts_at', new Date().toISOString())
      .order('starts_at');
    if (error) setError(errorMessage(error));
    else setGames(data as Game[]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sports = useMemo(() => [...new Set((games ?? []).map((g) => g.sport))].sort(), [games]);
  const leagues = useMemo(
    () => [...new Set((games ?? []).filter((g) => !sport || g.sport === sport).map((g) => g.league))].sort(),
    [games, sport],
  );
  const visible = (games ?? []).filter((g) => (!sport || g.sport === sport) && (!league || g.league === league));

  function onOddsChanged(outcomeId: string, odds: number) {
    setGames((gs) =>
      gs?.map((g) => ({ ...g, outcomes: g.outcomes.map((o) => (o.id === outcomeId ? { ...o, odds } : o)) })) ?? gs,
    );
    setSelection((s) => (s && s.outcome.id === outcomeId ? { ...s, outcome: { ...s.outcome, odds } } : s));
  }

  return (
    <div className="with-slip">
      <section className="content">
        <h1 className="page-title">Upcoming games</h1>
        <p className="muted page-sub">Tap a team to bet. Odds show what each coin pays back: 2.00 doubles your stake.</p>

        <div className="filters">
          <label className="field field-inline">
            <span>Sport</span>
            <select value={sport} onChange={(e) => { setSport(e.target.value); setLeague(''); }}>
              <option value="">All sports</option>
              {sports.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <label className="field field-inline">
            <span>League</span>
            <select value={league} onChange={(e) => setLeague(e.target.value)}>
              <option value="">All leagues</option>
              {leagues.map((l) => <option key={l}>{l}</option>)}
            </select>
          </label>
        </div>

        {error && <ErrorState message={error} onRetry={load} />}
        {!error && !games && <Loading label="Loading games…" />}
        {!error && games && visible.length === 0 && (
          <Empty title="No upcoming games">
            {games.length ? 'Nothing matches these filters.' : 'Check back later for new games.'}
          </Empty>
        )}

        <ul className="list">
          {visible.map((g) => (
            <li key={g.id} className="card">
              <div className="card-meta">
                <span>{g.sport} · {g.league}</span>
                <time dateTime={g.starts_at}>{formatTime(g.starts_at)}</time>
              </div>
              <p className="matchup">
                <span>{g.home_team}</span>
                <span className="vs">vs</span>
                <span>{g.away_team}</span>
              </p>
              <div className={`outcomes outcomes-${g.outcomes.length}`}>
                {sortOutcomes(g.outcomes).map((o) => {
                  const active = selection?.outcome.id === o.id;
                  return (
                    <button key={o.id} className={`outcome${active ? ' active' : ''}`} aria-pressed={active}
                      onClick={() => setSelection({ game: g, outcome: o })}>
                      <span className="outcome-label">{outcomeLabel(g, o.kind)}</span>
                      <span className="outcome-odds">{formatOdds(o.odds)}</span>
                      <span className="outcome-chance">{chanceFromOdds(o.odds)}% chance</span>
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <BetSlip selection={selection} onClose={() => setSelection(null)} onOddsChanged={onOddsChanged}
        onStale={() => void load()} />
    </div>
  );
}

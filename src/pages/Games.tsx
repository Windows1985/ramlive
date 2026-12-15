import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabase';
import { GAME_SELECT, normalizeGames, withOdds } from '../api';
import type { Game, Outcome, Prop, Selection } from '../types';
import { chanceFromOdds, errorMessage, formatOdds, formatTime, outcomeLabel, propLabel, sortOutcomes } from '../util';
import BetSlip from '../components/BetSlip';
import { Empty, ErrorState, Loading } from '../components/States';

export default function Games() {
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sport, setSport] = useState('');
  const [league, setLeague] = useState('');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [openProps, setOpenProps] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setError(null);
    const { data, error } = await supabase
      .from('games')
      .select(GAME_SELECT)
      .eq('status', 'scheduled')
      .gt('starts_at', new Date().toISOString())
      .order('starts_at');
    if (error) setError(errorMessage(error));
    else setGames(normalizeGames(data));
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
    setGames((gs) => (gs ? withOdds(gs, outcomeId, odds) : gs));
    setSelection((s) => (s && s.outcome.id === outcomeId ? { ...s, outcome: { ...s.outcome, odds } } : s));
  }

  function toggleProps(id: string) {
    setOpenProps((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function renderOutcome(g: Game, o: Outcome, prop?: Prop) {
    const active = selection?.outcome.id === o.id;
    return (
      <button key={o.id} className={`outcome${active ? ' active' : ''}`} aria-pressed={active}
        aria-label={`${prop ? `${outcomeLabel(g, o.kind)}, ${propLabel(prop)}` : outcomeLabel(g, o.kind)}, odds ${formatOdds(o.odds)}`}
        onClick={() => setSelection({ game: g, outcome: o, prop })}>
        <span className="outcome-label">{outcomeLabel(g, o.kind)}</span>
        <span className="outcome-odds">{formatOdds(o.odds)}</span>
        <span className="outcome-chance">{chanceFromOdds(o.odds)}% chance</span>
      </button>
    );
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
          {visible.map((g) => {
            const props = g.props.filter((p) => p.status === 'open');
            const expanded = openProps.has(g.id);
            return (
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
                  {sortOutcomes(g.outcomes).map((o) => renderOutcome(g, o))}
                </div>

                {props.length > 0 && (
                  <div className="props">
                    <button className="props-toggle" aria-expanded={expanded} onClick={() => toggleProps(g.id)}>
                      <span>Player props · {props.length}</span>
                      <span aria-hidden="true" className="chevron">{expanded ? '−' : '+'}</span>
                    </button>
                    {expanded && (
                      <ul className="prop-list">
                        {props.map((p) => (
                          <li key={p.id} className="prop">
                            <p className="prop-label">{propLabel(p)}</p>
                            <div className="outcomes outcomes-2">
                              {sortOutcomes(p.outcomes).map((o) => renderOutcome(g, o, p))}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <BetSlip selection={selection} onClose={() => setSelection(null)} onOddsChanged={onOddsChanged}
        onStale={() => void load()} />
    </div>
  );
}

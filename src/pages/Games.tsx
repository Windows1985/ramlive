import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabase';
import { GAME_SELECT, normalizeGames, withOdds } from '../api';
import type { Game, Outcome, Prop, Selection } from '../types';
import { MAX_PARLAY_PICKS, chanceFromOdds, errorMessage, formatTime, oddsX, outcomeLabel, propLabel, sortOutcomes } from '../util';
import BetSlip from '../components/BetSlip';
import ParlaySlip from '../components/ParlaySlip';
import { sfx } from '../juice/audio';
import { flyChip, haptic, pop, shake } from '../juice/fx';

type Move = 'up' | 'down';
import { Empty, ErrorState, Loading } from '../components/States';

export default function Games() {
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sport, setSport] = useState('');
  const [league, setLeague] = useState('');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [openProps, setOpenProps] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'single' | 'parlay'>('single');
  const [legs, setLegs] = useState<Selection[]>([]);
  const [parlayOpen, setParlayOpen] = useState(false);
  const [limitHit, setLimitHit] = useState(false);
  const [moves, setMoves] = useState<Record<string, Move>>({});
  const lastOdds = useRef(new Map<string, number>());

  /** Sportsbook-style odds movement: flash the price green (longer) or red (shorter) for a moment. */
  const markMoves = useCallback((changes: Record<string, Move>) => {
    if (!Object.keys(changes).length) return;
    setMoves((m) => ({ ...m, ...changes }));
    window.setTimeout(() => setMoves((m) => {
      const next = { ...m };
      for (const id of Object.keys(changes)) delete next[id];
      return next;
    }), 2600);
  }, []);

  const noteOdds = useCallback((id: string, odds: number) => {
    const prev = lastOdds.current.get(id);
    lastOdds.current.set(id, Number(odds));
    return prev !== undefined && prev !== Number(odds) ? (Number(odds) > prev ? 'up' : 'down') : null;
  }, []);

  const load = useCallback(async () => {
    setError(null);
    const { data, error } = await supabase
      .from('games')
      .select(GAME_SELECT)
      .eq('status', 'scheduled')
      .gt('starts_at', new Date().toISOString())
      .order('starts_at');
    if (error) {
      setError(errorMessage(error));
      return;
    }
    const fresh = normalizeGames(data);
    const changes: Record<string, Move> = {};
    for (const g of fresh) {
      for (const o of [...g.outcomes, ...g.props.flatMap((p) => p.outcomes)]) {
        const mv = noteOdds(o.id, o.odds);
        if (mv) changes[o.id] = mv;
      }
    }
    markMoves(changes);
    setGames(fresh);
    // Drop parlay picks that can no longer be bet on, and pick up current odds.
    const current = new Map<string, Selection>();
    for (const g of fresh) {
      for (const o of g.outcomes) current.set(o.id, { game: g, outcome: o });
      for (const p of g.props) if (p.status === 'open') for (const o of p.outcomes) current.set(o.id, { game: g, outcome: o, prop: p });
    }
    setLegs((ls) => ls.flatMap((l) => current.get(l.outcome.id) ?? []));
  }, [markMoves, noteOdds]);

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
    const mv = noteOdds(outcomeId, odds);
    if (mv) markMoves({ [outcomeId]: mv });
    setGames((gs) => (gs ? withOdds(gs, outcomeId, odds) : gs));
    setSelection((s) => (s && s.outcome.id === outcomeId ? { ...s, outcome: { ...s.outcome, odds } } : s));
  }

  function onParlayOddsChanged(current: Record<string, number>) {
    const changes: Record<string, Move> = {};
    for (const [id, o] of Object.entries(current)) {
      const mv = noteOdds(id, o);
      if (mv) changes[id] = mv;
    }
    markMoves(changes);
    setGames((gs) => (gs ? Object.entries(current).reduce((acc, [id, o]) => withOdds(acc, id, o), gs) : gs));
    setLegs((ls) => ls.map((l) => (current[l.outcome.id] !== undefined
      ? { ...l, outcome: { ...l.outcome, odds: current[l.outcome.id] } } : l)));
  }

  /** Tap in parlay mode: remove the pick, swap it within the same market, or add it. */
  function togglePick(pick: Selection, el: HTMLElement) {
    const market = (s: Selection) => s.prop?.id ?? `game:${s.game.id}`;
    setLimitHit(false);
    if (legs.some((l) => l.outcome.id === pick.outcome.id)) {
      setLegs(legs.filter((l) => l.outcome.id !== pick.outcome.id));
      sfx.remove();
      haptic(6);
      return;
    }
    let count = legs.length + 1;
    if (legs.some((l) => market(l) === market(pick))) {
      setLegs(legs.map((l) => (market(l) === market(pick) ? pick : l)));
      count = legs.length;
    } else if (legs.length >= MAX_PARLAY_PICKS) {
      setLimitHit(true);
      sfx.error();
      haptic([30, 40, 30]);
      shake(el);
      return;
    } else {
      setLegs([...legs, pick]);
    }
    // Combo feedback: pitch climbs with each pick, and a chip flies into the slip.
    sfx.combo(count);
    haptic(12);
    pop(el);
    requestAnimationFrame(() => {
      const desktop = window.matchMedia('(min-width: 1024px)').matches;
      const target = document.querySelector(desktop ? 'aside.slip .slip-title' : '.parlay-bar');
      void flyChip(el, target, oddsX(pick.outcome.odds)).then(() => pop(target, 1.4));
    });
  }

  function switchMode(next: 'single' | 'parlay') {
    if (next === mode) return;
    sfx.tick();
    haptic(5);
    if (next === 'parlay' && selection && legs.length === 0) setLegs([selection]);
    setSelection(null);
    setParlayOpen(false);
    setLimitHit(false);
    setMode(next);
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
    const active = mode === 'parlay' ? legs.some((l) => l.outcome.id === o.id) : selection?.outcome.id === o.id;
    const mv = moves[o.id];
    return (
      <button key={o.id} className={`outcome${active ? ' active' : ''}${mv ? ` odds-${mv}` : ''}`} aria-pressed={active}
        aria-label={`${prop ? `${outcomeLabel(g, o.kind)}, ${propLabel(prop)}` : outcomeLabel(g, o.kind)}, pays ${oddsX(o.odds)}`}
        onClick={(e) => {
          const el = e.currentTarget;
          if (mode === 'parlay') return togglePick({ game: g, outcome: o, prop }, el);
          sfx.tap();
          haptic(8);
          pop(el);
          setSelection({ game: g, outcome: o, prop });
        }}>
        <span className="outcome-label">{outcomeLabel(g, o.kind)}</span>
        <span className="outcome-odds" key={`${o.odds}`}>
          {mv && <span className="odds-arrow" aria-hidden="true">{mv === 'up' ? '▲' : '▼'}</span>}
          {oddsX(o.odds)}
        </span>
        <span className="outcome-chance">{chanceFromOdds(o.odds)}% chance</span>
      </button>
    );
  }

  return (
    <div className="with-slip">
      <section className="content">
        <h1 className="page-title">Upcoming games</h1>
        <p className="muted page-sub">
          {mode === 'single'
            ? 'Tap a team to bet. The number is what your stake is multiplied by if you win: 2x doubles it.'
            : 'Tap 2 to 8 results. Every pick must win, and the odds multiply: 2x and 1.5x make 3x.'}
        </p>

        <div className="tabs mode-tabs" role="tablist" aria-label="Bet type">
          <button role="tab" aria-selected={mode === 'single'} className={`tab${mode === 'single' ? ' active' : ''}`}
            onClick={() => switchMode('single')}>Single bet</button>
          <button role="tab" aria-selected={mode === 'parlay'} className={`tab${mode === 'parlay' ? ' active' : ''}`}
            onClick={() => switchMode('parlay')}>
            Parlay{legs.length > 0 && <span className="tab-count">{legs.length}</span>}
          </button>
        </div>
        {limitHit && <p className="notice" role="status">A parlay can have at most {MAX_PARLAY_PICKS} picks.</p>}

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
          {visible.map((g, gi) => {
            const props = g.props.filter((p) => p.status === 'open');
            const expanded = openProps.has(g.id);
            return (
              <li key={g.id} className="card card-enter" style={{ animationDelay: `${Math.min(gi, 8) * 45}ms` }}>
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
                    <button className="props-toggle" aria-expanded={expanded} onClick={() => { sfx.tick(); toggleProps(g.id); }}>
                      <span>Player props · {props.length}</span>
                      <span aria-hidden="true" className="chevron">{expanded ? '−' : '+'}</span>
                    </button>
                    {expanded && (
                      <ul className="prop-list props-open">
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

      {mode === 'single' ? (
        <BetSlip selection={selection} onClose={() => setSelection(null)} onOddsChanged={onOddsChanged}
          onStale={() => void load()} />
      ) : (
        <ParlaySlip legs={legs} open={parlayOpen} onOpen={() => setParlayOpen(true)} onClose={() => setParlayOpen(false)}
          onRemove={(id) => { setLimitHit(false); setLegs((ls) => ls.filter((l) => l.outcome.id !== id)); }}
          onClear={() => { setLimitHit(false); setLegs([]); }}
          onOddsChanged={onParlayOddsChanged} onStale={() => void load()} />
      )}
    </div>
  );
}

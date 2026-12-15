import { useState } from 'react';
import { chanceFromOdds, formatOdds, oddsFromChance, oddsX } from '../util';

export type OddsMode = 'chance' | 'odds';
type Key = 'home' | 'draw' | 'away';
type Fields = Record<Key, string>;

export interface OddsResult {
  home: number;
  away: number;
  draw: number | null;
}

const ODDS_RE = /^\d+(\.\d{1,2})?$/;
const PCT_RE = /^\d{1,2}$/;

/**
 * State for entering odds either as win chances (%) or as decimal odds.
 * Chance mode: the admin types home (and draw) %, away is the remainder to 100%.
 */
export function useOddsEditor(initial?: { home: number; away: number; draw?: number }) {
  const [mode, setMode] = useState<OddsMode>(initial ? 'odds' : 'chance');
  const [chance, setChance] = useState<Fields>({ home: '', draw: '', away: '' });
  const [odds, setOdds] = useState<Fields>({
    home: initial ? formatOdds(initial.home) : '',
    draw: initial?.draw ? formatOdds(initial.draw) : '',
    away: initial ? formatOdds(initial.away) : '',
  });

  function switchMode(next: OddsMode, hasDraw: boolean) {
    if (next === mode) return;
    if (next === 'chance') {
      // Convert current odds to chances, scaled so they add up to 100%.
      const r = compute('odds', hasDraw, chance, odds);
      if (r.odds) {
        const raw = [r.odds.home, ...(hasDraw && r.odds.draw ? [r.odds.draw] : [])].map((o) => 100 / o);
        const total = raw.reduce((a, b) => a + b, 0) + 100 / r.odds.away;
        const [h, d] = raw.map((x) => String(Math.round((x / total) * 100)));
        setChance({ home: h, draw: d ?? '', away: '' });
      }
    } else {
      const r = compute('chance', hasDraw, chance, odds);
      if (r.odds) {
        setOdds({
          home: formatOdds(r.odds.home),
          away: formatOdds(r.odds.away),
          draw: r.odds.draw ? formatOdds(r.odds.draw) : '',
        });
      }
    }
    setMode(next);
  }

  return { mode, switchMode, chance, setChance, odds, setOdds };
}

export type OddsEditorState = ReturnType<typeof useOddsEditor>;

interface Computed {
  odds: OddsResult | null;
  chances: Partial<Record<Key, number>>;
  total: number | null;
  error: string | null;
}

function compute(mode: OddsMode, hasDraw: boolean, chance: Fields, odds: Fields): Computed {
  if (mode === 'chance') {
    const parse = (s: string) => (PCT_RE.test(s.trim()) ? Number(s.trim()) : NaN);
    const home = parse(chance.home);
    const draw = hasDraw ? parse(chance.draw) : 0;
    const away = 100 - home - draw;
    const chances = { home, away, ...(hasDraw ? { draw } : {}) };
    if (Number.isNaN(home) || Number.isNaN(draw)) {
      return { odds: null, chances, total: null, error: 'Enter each chance as a whole number from 1 to 99.' };
    }
    if (home < 1 || (hasDraw && draw < 1) || away < 1) {
      return { odds: null, chances, total: null, error: 'Every outcome needs at least a 1% chance, and the total is 100%.' };
    }
    return {
      odds: { home: oddsFromChance(home), away: oddsFromChance(away), draw: hasDraw ? oddsFromChance(draw) : null },
      chances,
      total: 100,
      error: null,
    };
  }

  const keys: Key[] = hasDraw ? ['home', 'draw', 'away'] : ['home', 'away'];
  const values = keys.map((k) => odds[k].trim());
  const chances: Partial<Record<Key, number>> = {};
  keys.forEach((k, i) => {
    if (ODDS_RE.test(values[i]) && Number(values[i]) > 1) chances[k] = chanceFromOdds(Number(values[i]));
  });
  if (values.some((v) => !ODDS_RE.test(v) || Number(v) <= 1 || Number(v) > 1000)) {
    return { odds: null, chances, total: null, error: 'Odds must be above 1.00 with at most 2 decimals (for example 1.85).' };
  }
  const n = values.map(Number);
  const total = n.reduce((a, o) => a + 100 / o, 0);
  return {
    odds: { home: n[0], away: n[n.length - 1], draw: hasDraw ? n[1] : null },
    chances,
    total,
    error: null,
  };
}

/** Returns the odds to save, or an error message. */
export function readOdds(state: OddsEditorState, hasDraw: boolean): { odds: OddsResult | null; error: string | null } {
  const r = compute(state.mode, hasDraw, state.chance, state.odds);
  return { odds: r.odds, error: r.error };
}

interface Props {
  state: OddsEditorState;
  hasDraw: boolean;
  homeLabel: string;
  awayLabel: string;
}

export default function OddsEditor({ state, hasDraw, homeLabel, awayLabel }: Props) {
  const { mode, switchMode, chance, setChance, odds, setOdds } = state;
  const r = compute(mode, hasDraw, chance, odds);
  const rows: { key: Key; label: string }[] = [
    { key: 'home', label: homeLabel || 'Home' },
    ...(hasDraw ? [{ key: 'draw' as Key, label: 'Draw' }] : []),
    { key: 'away', label: awayLabel || 'Away' },
  ];

  return (
    <fieldset className="odds-editor">
      <div className="odds-editor-head">
        <legend>Chances</legend>
        <div className="mini-tabs" role="radiogroup" aria-label="Enter as">
          <button type="button" role="radio" aria-checked={mode === 'chance'} className={mode === 'chance' ? 'active' : ''}
            onClick={() => switchMode('chance', hasDraw)}>Win %</button>
          <button type="button" role="radio" aria-checked={mode === 'odds'} className={mode === 'odds' ? 'active' : ''}
            onClick={() => switchMode('odds', hasDraw)}>Odds</button>
        </div>
      </div>

      {rows.map(({ key, label }, i) => {
        const isRemainder = mode === 'chance' && i === rows.length - 1;
        const pct = r.chances[key];
        const computedOdds = r.odds ? (key === 'draw' ? r.odds.draw : r.odds[key]) : null;
        return (
          <div className="odds-row" key={key}>
            <span className="odds-row-label">{label}</span>
            {mode === 'chance' ? (
              isRemainder ? (
                <span className="odds-row-auto" aria-label={`${label} win chance`}>
                  {pct !== undefined && !Number.isNaN(pct) && pct >= 0 ? `${pct}%` : '—'}
                </span>
              ) : (
                <span className="input-suffix">
                  <input inputMode="numeric" aria-label={`${label} win chance`} value={chance[key]} placeholder="50"
                    onChange={(e) => setChance({ ...chance, [key]: e.target.value.replace(/\D/g, '').slice(0, 2) })} />
                  <span aria-hidden="true">%</span>
                </span>
              )
            ) : (
              <span className="input-suffix">
                <input inputMode="decimal" aria-label={`${label} odds`} value={odds[key]} placeholder="2.00"
                  onChange={(e) => setOdds({ ...odds, [key]: e.target.value.replace(/[^0-9.]/g, '').slice(0, 7) })} />
                <span aria-hidden="true">x</span>
              </span>
            )}
            <span className="odds-row-result">
              {mode === 'chance'
                ? computedOdds ? <>pays <strong>{oddsX(computedOdds)}</strong></> : null
                : pct !== undefined ? <><strong>{pct}%</strong> chance</> : null}
            </span>
          </div>
        );
      })}

      <p className="muted small">
        {mode === 'chance'
          ? `${awayLabel || 'Away'} gets the rest so the total is 100%. Lower chance = bigger payout.`
          : r.total !== null
            ? `Chances add up to ${Math.round(r.total)}%. ${Math.round(r.total) < 100 ? 'Under 100% means players are favoured.' : Math.round(r.total) > 100 ? 'Over 100% builds in a margin.' : ''}`
            : 'Lower odds = more likely. 2x is a 50% chance.'}
      </p>
    </fieldset>
  );
}

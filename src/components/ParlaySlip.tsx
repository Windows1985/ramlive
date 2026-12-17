import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '../supabase';
import { useAuth } from '../auth';
import CountUp from '../juice/CountUp';
import { sfx } from '../juice/audio';
import { balanceEl, flyCoins, haptic, pop, shake } from '../juice/fx';
import type { Selection } from '../types';
import {
  errorMessage, formatCoins, oddsX, outcomeLabel, parlayOdds, parlayPayout, parlayTooBig, propLabel,
} from '../util';

interface Props {
  legs: Selection[];
  /** Mobile only: whether the sheet is expanded. The desktop panel is always shown. */
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onRemove: (outcomeId: string) => void;
  onClear: () => void;
  /** Called with every pick's current odds when the server rejects stale odds. */
  onOddsChanged: (odds: Record<string, number>) => void;
  onStale: () => void;
}

interface Placed {
  picks: number;
  stake: number;
  odds: number;
  payout: number;
}

export default function ParlaySlip({ legs, open, onOpen, onClose, onRemove, onClear, onOddsChanged, onStale }: Props) {
  const { profile, setBalance } = useAuth();
  const [stakeText, setStakeText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const key = legs.map((l) => l.outcome.id).join(',');
  useEffect(() => {
    setError(null);
    if (key) setPlaced(null);
  }, [key]);

  const balance = profile?.balance ?? 0;
  const stake = /^\d+$/.test(stakeText) ? parseInt(stakeText, 10) : NaN;
  const stakeValid = Number.isSafeInteger(stake) && stake > 0;
  const tooMuch = stakeValid && stake > balance;
  const odds = legs.map((l) => Number(l.outcome.odds));
  const tooBig = legs.length > 0 && parlayTooBig(odds);
  const enough = legs.length >= 2;
  const returns = stakeValid && enough ? parlayPayout(stake, odds) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!enough || !stakeValid || tooMuch || tooBig || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const { data, error } = await supabase.rpc('place_parlay', {
      p_outcome_ids: legs.map((l) => l.outcome.id),
      p_seen_odds: odds,
      p_stake: stake,
    });
    setBusy(false);

    if (error) {
      sfx.error();
      haptic([30, 50, 30]);
      shake(formRef.current);
      if (error.message === 'ODDS_CHANGED') {
        let current: Record<string, number> = {};
        try {
          current = Object.fromEntries(
            Object.entries(JSON.parse(error.details ?? '{}') as Record<string, unknown>).map(([k, v]) => [k, Number(v)]),
          );
        } catch {
          /* fall through to a reload */
        }
        const changed = legs.filter((l) => current[l.outcome.id] !== undefined && current[l.outcome.id] !== Number(l.outcome.odds));
        if (changed.length === 0) {
          onStale();
          setNotice('The odds have changed. Check your picks and confirm again.');
        } else {
          onOddsChanged(current);
          setNotice(
            'The odds changed: ' +
              changed.map((l) => `${outcomeLabel(l.game, l.outcome.kind)} ${oddsX(l.outcome.odds)} → ${oddsX(current[l.outcome.id])}`).join(', ') +
              '. Check your parlay and confirm again.',
          );
        }
      } else {
        setError(errorMessage(error));
        if (error.message.startsWith('Betting is closed') || error.message === 'Selection not found') onStale();
      }
      return;
    }

    const result = data as { balance: number; odds: number; potential_payout: number };
    // Coins leave the balance and land in the slip; the header rolls down as they go.
    sfx.placed();
    haptic([10, 30, 20]);
    const slipEl = document.querySelector('aside.slip .slip-title');
    void flyCoins(balanceEl(), slipEl, Math.min(12, 3 + Math.round(Math.log2(stake))), (i) => sfx.coin(i)).then(() => pop(document.querySelector('.ticket-stamp'), 1.2));
    setBalance(result.balance);
    setPlaced({ picks: legs.length, stake, odds: Number(result.odds), payout: result.potential_payout });
    setStakeText('');
    setNotice(null);
    onClear();
  }

  function done() {
    setPlaced(null);
    onClose();
  }

  const showSheet = open && (legs.length > 0 || placed !== null);

  return (
    <>
      {legs.length > 0 && !showSheet && (
        <button className={`parlay-bar heat-${Math.min(legs.length, 5)}`} onClick={() => { sfx.tick(); onOpen(); }}>
          <span>
            <strong>Parlay · {legs.length} {legs.length === 1 ? 'pick' : 'picks'}</strong>
            <span className="muted"> · </span>
            {enough
              ? <CountUp className="bar-odds" value={Math.round(parlayOdds(odds) * 100) / 100} decimals={2} duration={450} format={(n) => oddsX(n)} />
              : <span className="muted">add 1 more</span>}
          </span>
          <span className="parlay-bar-cta">Review</span>
        </button>
      )}
      <div className={`sheet-backdrop${showSheet ? ' open' : ''}`} onClick={() => !busy && (placed ? done() : onClose())} />
      <aside className={`slip${showSheet ? ' open' : ''}`} aria-label="Parlay slip">
        <div className="slip-head">
          <h2 className="slip-title">Parlay{legs.length ? ` · ${legs.length}` : ''}</h2>
          <div className="slip-head-actions">
            {legs.length > 0 && !busy && (
              <button className="btn btn-ghost btn-small" onClick={onClear}>Clear</button>
            )}
            <button className="btn btn-ghost btn-small slip-close" onClick={placed ? done : onClose} disabled={busy}>
              Close
            </button>
          </div>
        </div>

        {placed && (
          <div className="slip-body">
            <div className="ticket-stamp" role="status">
              <svg className="stamp-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              <span>Parlay placed</span>
            </div>
            <dl className="kv">
              <dt>Picks</dt><dd>{placed.picks}</dd>
              <dt>Stake</dt><dd>{formatCoins(placed.stake)}</dd>
              <dt>Odds</dt><dd>{oddsX(placed.odds)}</dd>
              <dt>Returns if all win</dt><dd><CountUp className="payout-value" value={placed.payout} format={formatCoins} duration={1100} /></dd>
              <dt>Profit</dt><dd>+{formatCoins(placed.payout - placed.stake)}</dd>
            </dl>
            <button className="btn btn-secondary btn-block" onClick={done}>Done</button>
          </div>
        )}

        {!placed && legs.length === 0 && (
          <p className="muted">Tap 2 to 8 results to build a parlay. Every pick must win, and the odds multiply together.</p>
        )}

        {!placed && legs.length > 0 && (
          <form ref={formRef} className="slip-body" onSubmit={submit}>
            <ul className="leg-list">
              {legs.map((l) => (
                <li key={l.outcome.id} className="leg leg-enter">
                  <div className="leg-text">
                    <p className="leg-pick">{outcomeLabel(l.game, l.outcome.kind)}</p>
                    {l.prop && <p className="slip-prop">{propLabel(l.prop)}</p>}
                    <p className="muted small">{l.game.home_team} vs {l.game.away_team}</p>
                  </div>
                  <span className="leg-odds">{oddsX(l.outcome.odds)}</span>
                  <button type="button" className="leg-remove" onClick={() => onRemove(l.outcome.id)} disabled={busy}
                    aria-label={`Remove ${outcomeLabel(l.game, l.outcome.kind)}${l.prop ? `, ${propLabel(l.prop)}` : ''}`}>
                    ×
                  </button>
                </li>
              ))}
            </ul>

            <div className="slip-odds">
              <span className="muted">Combined odds</span>
              <span className="odds-value combo-odds">
                {enough ? <CountUp value={Math.round(parlayOdds(odds) * 100) / 100} decimals={2} duration={450} format={(n) => oddsX(n)} /> : '—'}
              </span>
            </div>
            {!enough && <p className="muted small">Add at least one more pick.</p>}
            {tooBig && <p className="error-text" role="alert">Combined odds can be at most 1000x. Remove a pick.</p>}

            <label className="field">
              <span>Stake</span>
              <input inputMode="numeric" pattern="[0-9]*" placeholder="0" value={stakeText}
                onChange={(e) => setStakeText(e.target.value.replace(/[^0-9]/g, '').slice(0, 12))} />
              <small className={tooMuch ? 'error-text' : 'muted'}>
                {tooMuch ? 'Stake is more than your balance.' : `Balance: ${formatCoins(balance)} coins`}
              </small>
            </label>
            <div className="slip-return">
              <div className="slip-odds">
                <span className="muted">If every pick wins, you get back</span>
                <span className="payout-value">{returns !== null ? <CountUp value={returns} format={formatCoins} duration={350} /> : '—'}</span>
              </div>
              {returns !== null && (
                <p className="muted small slip-profit">
                  Your {formatCoins(stake)} stake + {formatCoins(returns - stake)} profit
                </p>
              )}
            </div>
            {notice && <p className="notice" role="status">{notice}</p>}
            {error && <p className="error-text" role="alert">{error}</p>}
            <button className="btn btn-primary btn-block" disabled={!enough || !stakeValid || tooMuch || tooBig || busy}>
              {busy ? 'Placing parlay…' : 'Confirm parlay'}
            </button>
          </form>
        )}
      </aside>
    </>
  );
}

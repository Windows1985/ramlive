import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '../supabase';
import { useAuth } from '../auth';
import type { Selection } from '../types';
import { chanceFromOdds, errorMessage, formatCoins, formatOdds, formatTime, outcomeLabel, payout, propLabel } from '../util';

interface Props {
  selection: Selection | null;
  onClose: () => void;
  /** Called with the new odds when the server rejects the bet because odds moved. */
  onOddsChanged: (outcomeId: string, odds: number) => void;
  /** Called when betting has closed or the game is gone, so the list can refresh. */
  onStale: () => void;
}

interface Placed {
  label: string;
  stake: number;
  odds: number;
  payout: number;
}

export default function BetSlip({ selection, onClose, onOddsChanged, onStale }: Props) {
  const { profile, setBalance } = useAuth();
  const [stakeText, setStakeText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const outcomeId = selection?.outcome.id;
  useEffect(() => {
    setError(null);
    setNotice(null);
    setPlaced(null);
    if (outcomeId && window.matchMedia('(min-width: 1024px)').matches) inputRef.current?.focus();
  }, [outcomeId]);

  const balance = profile?.balance ?? 0;
  const stake = /^\d+$/.test(stakeText) ? parseInt(stakeText, 10) : NaN;
  const stakeValid = Number.isSafeInteger(stake) && stake > 0;
  const tooMuch = stakeValid && stake > balance;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!selection || !stakeValid || tooMuch || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const seenOdds = Number(selection.outcome.odds);
    const { data, error } = await supabase.rpc('place_bet', {
      p_outcome_id: selection.outcome.id,
      p_stake: stake,
      p_seen_odds: seenOdds,
    });
    setBusy(false);

    if (error) {
      if (error.message === 'ODDS_CHANGED') {
        const newOdds = Number(error.details);
        onOddsChanged(selection.outcome.id, newOdds);
        setNotice(`The odds changed from ${formatOdds(seenOdds)} to ${formatOdds(newOdds)}. Check your bet and confirm again.`);
      } else {
        setError(errorMessage(error));
        if (error.message.startsWith('Betting is closed') || error.message === 'Selection not found') onStale();
      }
      return;
    }

    const result = data as { balance: number; odds: number; potential_payout: number };
    setBalance(result.balance);
    setPlaced({
      label: selection.prop
        ? `${outcomeLabel(selection.game, selection.outcome.kind)} · ${propLabel(selection.prop)}`
        : outcomeLabel(selection.game, selection.outcome.kind),
      stake,
      odds: result.odds,
      payout: result.potential_payout,
    });
    setStakeText('');
  }

  return (
    <>
      <div className={`sheet-backdrop${selection ? ' open' : ''}`} onClick={() => !busy && onClose()} />
      <aside className={`slip${selection ? ' open' : ''}`} aria-label="Bet slip">
        <div className="slip-head">
          <h2 className="slip-title">Bet slip</h2>
          {selection && (
            <button className="btn btn-ghost btn-small" onClick={onClose} disabled={busy}>
              Close
            </button>
          )}
        </div>

        {!selection && <p className="muted">Tap a team to start a bet.</p>}

        {selection && placed && (
          <div className="slip-body">
            <p className="success-text" role="status">Bet placed</p>
            <dl className="kv">
              <dt>Pick</dt><dd>{placed.label}</dd>
              <dt>Stake</dt><dd>{formatCoins(placed.stake)}</dd>
              <dt>Odds</dt><dd>{formatOdds(placed.odds)}</dd>
              <dt>Returns if it wins</dt><dd>{formatCoins(placed.payout)}</dd>
              <dt>Profit</dt><dd>+{formatCoins(placed.payout - placed.stake)}</dd>
            </dl>
            <button className="btn btn-secondary btn-block" onClick={onClose}>Done</button>
          </div>
        )}

        {selection && !placed && (
          <form className="slip-body" onSubmit={submit}>
            <div>
              <p className="slip-pick">{outcomeLabel(selection.game, selection.outcome.kind)}</p>
              {selection.prop && <p className="slip-prop">{propLabel(selection.prop)}</p>}
              <p className="muted small">
                {selection.game.home_team} vs {selection.game.away_team} · {formatTime(selection.game.starts_at)}
              </p>
            </div>
            <div className="slip-odds">
              <span className="muted">Odds</span>
              <span className="odds-value">
                {formatOdds(selection.outcome.odds)}
                <span className="muted odds-chance"> · {chanceFromOdds(selection.outcome.odds)}% chance</span>
              </span>
            </div>
            <label className="field">
              <span>Stake</span>
              <input ref={inputRef} inputMode="numeric" pattern="[0-9]*" placeholder="0" value={stakeText}
                onChange={(e) => setStakeText(e.target.value.replace(/[^0-9]/g, '').slice(0, 12))} />
              <small className={tooMuch ? 'error-text' : 'muted'}>
                {tooMuch ? 'Stake is more than your balance.' : `Balance: ${formatCoins(balance)} coins`}
              </small>
            </label>
            <div className="slip-return">
              <div className="slip-odds">
                <span className="muted">If it wins, you get back</span>
                <span className="payout-value">{stakeValid ? formatCoins(payout(stake, selection.outcome.odds)) : '—'}</span>
              </div>
              {stakeValid && (
                <p className="muted small slip-profit">
                  Your {formatCoins(stake)} stake + {formatCoins(payout(stake, selection.outcome.odds) - stake)} profit
                </p>
              )}
            </div>
            {notice && <p className="notice" role="status">{notice}</p>}
            {error && <p className="error-text" role="alert">{error}</p>}
            <button className="btn btn-primary btn-block" disabled={!stakeValid || tooMuch || busy}>
              {busy ? 'Placing bet…' : 'Confirm bet'}
            </button>
          </form>
        )}
      </aside>
    </>
  );
}
